import { UNTRUSTED, WebError, decodeEntities, defaultDeps, request, squash, stripTags, type Page, type WebDeps } from './web-core.js';
import { webBridge, type PageRenderer } from './web-render.js';

/**
 * `web_search` without an account. Free search engines rate-limit scripts quickly (DuckDuckGo answers "limiting
 * automated searches" after a handful of queries), so one engine is not a design. Instead:
 *
 * - a chain of engines is tried in order; the first that answers wins;
 * - each engine has a circuit breaker: a block or repeated failure takes it out of the chain for a growing time, and a
 *   search that finds every engine cooling down fails at once, without touching the network;
 * - inside the desktop app, pages are rendered by a hidden browser window in its own throwaway profile (web-render.ts),
 *   which passes the JavaScript and proof-of-work checks that a plain HTTP request fails; without the shell (the plain
 *   dev server) the same engines are read over HTTP, with fewer of them working;
 * - searches run one at a time, each engine is spaced out, and answers are cached for ten minutes;
 * - a Brave Search or Tavily API key in the environment adds an engine that goes first (still optional).
 */

export const SEARCH_DEFAULT_RESULTS = 8;
export const SEARCH_MAX_RESULTS = 15;

const SEARCH_CACHE_MS = 10 * 60_000;
const SEARCH_CACHE_SIZE = 100;
const SEARCH_DEADLINE_MS = 75_000;
const SEARCH_QUEUE_LIMIT = 16;
const HTTP_GAP_MS = 1_500;
const BROWSER_GAP_MS = 2_000;
const BLOCKED_BASE_MS = 60_000;
const BLOCKED_MAX_MS = 15 * 60_000;
const ERROR_BASE_MS = 20_000;
const ERROR_MAX_MS = 5 * 60_000;

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

/** The engine refused: a rate limit, a bot check or a captcha. Retrying soon makes it worse. */
export class SearchBlocked extends WebError {}

// ---------------------------------------------------------------- parsing

const hrefOf = (attributes: string) => {
  const match = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes);
  return match ? decodeEntities(match[1] ?? match[2] ?? '').trim() : '';
};

const isWebUrl = (value: string) => /^https?:\/\//i.test(value);

/** DuckDuckGo wraps result links as //duckduckgo.com/l/?uddg=<encoded target>; this returns the target. */
export function unwrapResultLink(href: string): string | null {
  const raw = decodeEntities(href).trim();
  try {
    const url = new URL(raw, 'https://duckduckgo.com');
    if (/(^|\.)duckduckgo\.com$/.test(url.hostname)) {
      const target = url.searchParams.get('uddg');
      // An ad (y.js) or any other DuckDuckGo-internal link is not a result.
      return target && /^https?:\/\//i.test(target) ? target : null;
    }
    return /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function parseSearchResults(html: string): SearchResult[] {
  const results: SearchResult[] = [];
  const anchors = [...html.matchAll(/<a\b([^>]*\bresult__a\b[^>]*)>([\s\S]*?)<\/a\s*>/gi)];
  anchors.forEach((match, index) => {
    const url = unwrapResultLink(hrefOf(match[1]!));
    if (!url) return;
    const from = match.index! + match[0].length;
    const to = anchors[index + 1]?.index ?? html.length;
    const snippet = /<(?:a|div|td)\b[^>]*\bresult__snippet\b[^>]*>([\s\S]*?)<\/(?:a|div|td)\s*>/i.exec(html.slice(from, to));
    results.push({ title: squash(stripTags(match[2]!)) || url, url, snippet: snippet ? squash(stripTags(snippet[1]!)) : '' });
  });
  return results;
}

/** Bing sends results through bing.com/ck/a?...&u=a1<base64url of the target>. */
export function unwrapBingLink(href: string): string | null {
  const raw = decodeEntities(href).trim();
  try {
    const url = new URL(raw, 'https://www.bing.com');
    if (!/(^|\.)bing\.com$/.test(url.hostname)) return /^https?:$/.test(url.protocol) ? url.href : null;
    const wrapped = url.searchParams.get('u');
    if (!wrapped || !wrapped.startsWith('a1')) return null;
    const target = Buffer.from(wrapped.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    return isWebUrl(target) ? target : null;
  } catch {
    return null;
  }
}

export function parseBingResults(html: string): SearchResult[] {
  const results: SearchResult[] = [];
  const blocks = html.split(/<li\b[^>]*\bclass\s*=\s*"[^"]*\bb_algo\b[^"]*"[^>]*>/i).slice(1);
  for (const raw of blocks) {
    const block = raw.split(/<\/li\s*>/i)[0]!;
    const heading = /<h2\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a\s*>/i.exec(block);
    if (!heading) continue;
    const url = unwrapBingLink(hrefOf(heading[1]!));
    if (!url) continue;
    const snippet = /<(?:p|div)\b[^>]*\bclass\s*=\s*"[^"]*\b(?:b_lineclamp\d*|b_snippet|b_paractl)\b[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div)\s*>/i.exec(block)
      ?? /<div\b[^>]*\bclass\s*=\s*"[^"]*\bb_caption\b[^"]*"[^>]*>[\s\S]*?<p\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(block);
    const text = snippet ? squash(stripTags(snippet[1]!.replace(/<a\b[^>]*\bb_algoReadMore\b[\s\S]*?<\/a\s*>/gi, ''))) : '';
    results.push({ title: squash(stripTags(heading[2]!)) || url, url, snippet: text });
  }
  return results;
}

/** Mojeek: `<li>` items of `ul.results-standard`, a `a.title` link and a `p.s` description. */
export function parseMojeekResults(html: string): SearchResult[] {
  const results: SearchResult[] = [];
  const list = /<ul\b[^>]*\bclass\s*=\s*"[^"]*\bresults-standard\b[^"]*"[^>]*>([\s\S]*?)<\/ul\s*>/i.exec(html);
  if (!list) return results;
  for (const raw of list[1]!.split(/<li\b[^>]*>/i).slice(1)) {
    const anchor = /<a\b([^>]*\bclass\s*=\s*"[^"]*\btitle\b[^"]*"[^>]*)>([\s\S]*?)<\/a\s*>/i.exec(raw);
    if (!anchor) continue;
    const url = hrefOf(anchor[1]!);
    if (!isWebUrl(url)) continue;
    const snippet = /<p\b[^>]*\bclass\s*=\s*"[^"]*\bs\b[^"]*"[^>]*>([\s\S]*?)<\/p\s*>/i.exec(raw);
    results.push({ title: squash(stripTags(anchor[2]!)) || url, url, snippet: snippet ? squash(stripTags(snippet[1]!)) : '' });
  }
  return results;
}

/** Startpage: `a.result-title` (or `result-link`) with an `h2` and a `p.description`. */
export function parseStartpageResults(html: string): SearchResult[] {
  const results: SearchResult[] = [];
  const anchors = [...html.matchAll(/<a\b([^>]*\bclass\s*=\s*"[^"]*\bresult-(?:title|link)\b[^"]*"[^>]*)>([\s\S]*?)<\/a\s*>/gi)];
  anchors.forEach((match, index) => {
    const heading = /<h[23]\b[^>]*>([\s\S]*?)<\/h[23]\s*>/i.exec(match[2]!);
    const url = hrefOf(match[1]!);
    // The display-URL link above a result has no heading in it; only the title link does.
    if (!heading || !isWebUrl(url) || /(^|\.)startpage\.com$/.test(new URL(url).hostname)) return;
    const from = match.index! + match[0].length;
    const to = anchors[index + 1]?.index ?? html.length;
    const snippet = /<p\b[^>]*\bclass\s*=\s*"[^"]*\bdescription\b[^"]*"[^>]*>([\s\S]*?)<\/p\s*>/i.exec(html.slice(from, to));
    results.push({
      title: squash(stripTags(heading[1]!)) || url,
      url,
      snippet: snippet ? squash(stripTags(snippet[1]!)) : '',
    });
  });
  return results;
}

// ---------------------------------------------------------------- engines

export interface SearchContext {
  deps: WebDeps;
  renderer: PageRenderer;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

export interface SearchEngine {
  id: string;
  label: string;
  /** Whether this engine can be tried in this environment (an API key is set, a browser is there, ...). */
  available(context: SearchContext): boolean;
  /** Gap kept between two requests to this engine. */
  gapMs(context: SearchContext): number;
  search(query: string, context: SearchContext): Promise<SearchResult[]>;
}

const BLOCK_WORDS = /captcha|unusual traffic|are you a human|verify you are human|anomaly-modal|bots use|anubis|just a moment|access denied|too many requests|rate.?limit|automated (?:queries|requests|searches)/i;

interface PageEngine {
  id: string;
  label: string;
  /** `preferred`: a browser when there is one, plain HTTP otherwise; `only`: needs a real browser; `never`: HTTP is enough and cheaper. */
  browser: 'preferred' | 'only' | 'never';
  http: (query: string) => { url: string; init?: RequestInit };
  /** The URL the browser opens (a GET, which a browser can do for every engine). */
  page: (query: string) => string;
  parse: (html: string) => SearchResult[];
  /** CSS selector that shows up once results are drawn, so the browser knows when to read the page. */
  waitFor: string;
  noResults?: RegExp;
}

async function httpPage(def: PageEngine, query: string, context: SearchContext): Promise<Page> {
  const { url, init } = def.http(query);
  return request(url, init ?? {}, context.deps, context.signal);
}

const wordsOf = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3);

/**
 * A search engine that takes a script for a bot (Bing does) answers with decoys: a full page of results that have
 * nothing to do with the query, some of them not safe for work. A real answer mentions at least one of the query's
 * words somewhere in a title, link or snippet; a page where nothing does is treated as a block.
 */
export function assertRelevant(label: string, query: string, results: SearchResult[]): SearchResult[] {
  const wanted = new Set(wordsOf(query));
  if (!wanted.size) return results;
  const hit = results.some((result) => wordsOf(`${result.title} ${result.snippet} ${result.url}`).some((word) => wanted.has(word)));
  if (!hit) throw new SearchBlocked(`${label} answered with results that do not match the query (its answer to automated traffic).`);
  return results;
}

function interpret(def: PageEngine, page: Page, query: string): SearchResult[] {
  if (page.status === 202 || page.status === 429 || page.status === 403 || page.status === 503) {
    throw new SearchBlocked(`${def.label} answered HTTP ${page.status} (rate limit or bot check).`);
  }
  if (page.status >= 400) throw new WebError(`${def.label} answered HTTP ${page.status}.`);
  const results = def.parse(page.body);
  if (results.length) return assertRelevant(def.label, query, results);
  if (def.noResults?.test(page.body)) return [];
  if (BLOCK_WORDS.test(page.body)) throw new SearchBlocked(`${def.label} showed a bot check instead of results.`);
  throw new WebError(`${def.label} returned a page without recognisable results (its layout may have changed).`);
}

function scraped(def: PageEngine): SearchEngine {
  const viaBrowser = (context: SearchContext) => def.browser !== 'never' && context.renderer.available();
  return {
    id: def.id,
    label: def.label,
    available: (context) => def.browser !== 'only' || context.renderer.available(),
    gapMs: (context) => (viaBrowser(context) ? BROWSER_GAP_MS : HTTP_GAP_MS),
    async search(query, context) {
      if (viaBrowser(context)) {
        try {
          const rendered = await context.renderer.render(def.page(query), { waitFor: def.waitFor, signal: context.signal });
          return interpret(def, { url: rendered.url, status: rendered.status, contentType: 'text/html', body: rendered.html }, query);
        } catch (error) {
          if (context.signal?.aborted || error instanceof SearchBlocked || def.browser === 'only') throw error;
          // The window failed (closed, timed out): the plain request is the second try for this engine.
        }
      }
      return interpret(def, await httpPage(def, query, context), query);
    },
  };
}

const q = encodeURIComponent;

const BING = scraped({
  id: 'bing',
  label: 'Bing',
  browser: 'preferred',
  http: (query) => ({ url: `https://www.bing.com/search?q=${q(query)}&setlang=en&count=15` }),
  page: (query) => `https://www.bing.com/search?q=${q(query)}&setlang=en&count=15`,
  parse: parseBingResults,
  waitFor: 'li.b_algo',
  noResults: /There are no results for|No results found for/i,
});

const DUCKDUCKGO = scraped({
  id: 'duckduckgo',
  label: 'DuckDuckGo',
  browser: 'preferred',
  http: (query) => ({
    url: 'https://html.duckduckgo.com/html/',
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', referer: 'https://html.duckduckgo.com/' },
      body: new URLSearchParams({ q: query, kl: 'wt-wt' }).toString(),
    },
  }),
  page: (query) => `https://html.duckduckgo.com/html/?q=${q(query)}&kl=wt-wt`,
  parse: parseSearchResults,
  waitFor: 'a.result__a',
  noResults: /No results\.|no-results/i,
});

const STARTPAGE = scraped({
  id: 'startpage',
  label: 'Startpage',
  browser: 'only',
  http: (query) => ({ url: `https://www.startpage.com/do/search?q=${q(query)}` }),
  page: (query) => `https://www.startpage.com/do/search?q=${q(query)}`,
  parse: parseStartpageResults,
  waitFor: 'a.result-title, a.result-link',
  noResults: /No results found/i,
});

const MOJEEK = scraped({
  id: 'mojeek',
  label: 'Mojeek',
  browser: 'preferred',
  http: (query) => ({ url: `https://www.mojeek.com/search?q=${q(query)}` }),
  page: (query) => `https://www.mojeek.com/search?q=${q(query)}`,
  parse: parseMojeekResults,
  waitFor: 'ul.results-standard',
  noResults: /No pages found matching/i,
});

/** Brave's official API: the free tier is enough for an agent, and it never blocks. */
const BRAVE_API: SearchEngine = {
  id: 'brave-api',
  label: 'Brave Search API',
  available: (context) => !!context.env.BRAVE_SEARCH_API_KEY?.trim() || !!context.env.BRAVE_API_KEY?.trim(),
  gapMs: () => 1_100,
  async search(query, context) {
    const key = (context.env.BRAVE_SEARCH_API_KEY ?? context.env.BRAVE_API_KEY ?? '').trim();
    const page = await apiRequest(`https://api.search.brave.com/res/v1/web/search?q=${q(query)}&count=${SEARCH_MAX_RESULTS}`, {
      headers: { accept: 'application/json', 'x-subscription-token': key },
    }, 'Brave Search API', context);
    const data = parseJson(page.body) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
    return (data.web?.results ?? []).filter((item) => item.url && isWebUrl(item.url)).map((item) => ({
      title: squash(stripTags(item.title ?? '')) || item.url!,
      url: item.url!,
      snippet: squash(stripTags(item.description ?? '')),
    }));
  },
};

const TAVILY_API: SearchEngine = {
  id: 'tavily',
  label: 'Tavily API',
  available: (context) => !!context.env.TAVILY_API_KEY?.trim(),
  gapMs: () => 500,
  async search(query, context) {
    const page = await apiRequest('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${context.env.TAVILY_API_KEY!.trim()}` },
      body: JSON.stringify({ query, max_results: SEARCH_MAX_RESULTS }),
    }, 'Tavily', context);
    const data = parseJson(page.body) as { results?: Array<{ title?: string; url?: string; content?: string }> };
    return (data.results ?? []).filter((item) => item.url && isWebUrl(item.url)).map((item) => ({
      title: squash(item.title ?? '') || item.url!,
      url: item.url!,
      snippet: squash(item.content ?? '').slice(0, 400),
    }));
  },
};

/** Wikipedia's search API: no key, never blocks, and only useful for factual topics, so it is the last resort. */
const WIKIPEDIA: SearchEngine = {
  id: 'wikipedia',
  label: 'Wikipedia',
  available: () => true,
  gapMs: () => 500,
  async search(query, context) {
    const page = await apiRequest(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q(query)}&srlimit=${SEARCH_MAX_RESULTS}&format=json&utf8=1`, {
      // Wikimedia answers HTTP 429 to a browser-like agent and asks automated clients to name themselves.
      headers: { 'user-agent': 'howlness/1.0 (agent web search fallback)' },
    }, 'Wikipedia', context);
    const data = parseJson(page.body) as { query?: { search?: Array<{ title?: string; snippet?: string }> } };
    return (data.query?.search ?? []).filter((item) => item.title).map((item) => ({
      title: `${item.title} (Wikipedia)`,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title!.replace(/ /g, '_'))}`,
      snippet: squash(stripTags(item.snippet ?? '')),
    }));
  },
};

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new WebError('The search API answered something that is not JSON.');
  }
}

async function apiRequest(url: string, init: RequestInit, label: string, context: SearchContext): Promise<Page> {
  const page = await request(url, init, context.deps, context.signal);
  if (page.status === 429) throw new SearchBlocked(`${label} says the quota or rate limit is used up.`);
  if (page.status === 401 || page.status === 403) throw new SearchBlocked(`${label} refused the API key (HTTP ${page.status}).`);
  if (page.status >= 400) throw new WebError(`${label} answered HTTP ${page.status}.`);
  return page;
}

/** Keyed APIs first, then the engines that need the hidden browser, then those a plain request can still read; Wikipedia answers when the rest do not. */
export const DEFAULT_ENGINES: SearchEngine[] = [BRAVE_API, TAVILY_API, STARTPAGE, BING, DUCKDUCKGO, MOJEEK, WIKIPEDIA];

// ---------------------------------------------------------------- breaker

type FailureKind = 'blocked' | 'error';

/** Takes an engine out of the chain after a block or repeated failures, for a time that doubles each time it fails again. */
export class Breaker {
  #failures = 0;
  #trips = 0;
  #openUntil = 0;
  reason = '';

  waitMs(now: number): number {
    return Math.max(0, this.#openUntil - now);
  }

  success(): void {
    this.#failures = 0;
    this.#trips = 0;
    this.#openUntil = 0;
    this.reason = '';
  }

  fail(now: number, kind: FailureKind, reason: string): void {
    this.reason = reason;
    this.#failures += 1;
    if (kind === 'blocked') {
      this.#openUntil = now + Math.min(BLOCKED_MAX_MS, BLOCKED_BASE_MS * 2 ** this.#trips);
      this.#trips += 1;
    } else if (this.#failures >= 2) {
      this.#openUntil = now + Math.min(ERROR_MAX_MS, ERROR_BASE_MS * 2 ** this.#trips);
      this.#trips += 1;
    }
  }
}

// --------------------------------------------------------------- searcher

export interface SearchAnswer {
  results: SearchResult[];
  /** Label of the engine that answered. */
  engine: string;
}

interface Attempt {
  engine: string;
  outcome: 'blocked' | 'failed' | 'cooling' | 'empty';
  detail: string;
}

const seconds = (ms: number) => (ms >= 90_000 ? `${Math.round(ms / 60_000)} min` : `${Math.max(1, Math.round(ms / 1000))} s`);

export interface SearcherOptions {
  deps?: WebDeps;
  engines?: SearchEngine[];
  renderer?: PageRenderer;
  env?: NodeJS.ProcessEnv;
}

export class WebSearcher {
  #queue: Promise<unknown> = Promise.resolve();
  #pending = 0;
  #cache = new Map<string, { at: number; answer: SearchAnswer }>();
  #breakers = new Map<string, Breaker>();
  #lastAt = new Map<string, number>();
  readonly #deps: WebDeps;
  readonly #engines: SearchEngine[];
  readonly #renderer: PageRenderer;
  readonly #env: NodeJS.ProcessEnv;

  constructor(options: SearcherOptions | WebDeps = {}) {
    // A bare WebDeps (the old signature) is still accepted.
    const resolved: SearcherOptions = 'fetch' in options ? { deps: options } : options;
    this.#deps = resolved.deps ?? defaultDeps;
    this.#engines = resolved.engines ?? DEFAULT_ENGINES;
    this.#renderer = resolved.renderer ?? webBridge;
    this.#env = resolved.env ?? process.env;
  }

  /** Per-engine state, for the log and for tests. */
  status(): Array<{ id: string; waitMs: number; reason: string }> {
    const now = this.#deps.now();
    return this.#engines.map((engine) => ({ id: engine.id, waitMs: this.#breaker(engine.id).waitMs(now), reason: this.#breaker(engine.id).reason }));
  }

  /** Searches run one at a time, spaced out per engine, so a burst of agent calls does not get the machine's address blocked. */
  search(query: string, signal?: AbortSignal): Promise<SearchAnswer> {
    const key = query.trim().toLowerCase().replace(/\s+/g, ' ');
    const hit = this.#cache.get(key);
    if (hit && this.#deps.now() - hit.at < SEARCH_CACHE_MS) return Promise.resolve(hit.answer);
    if (this.#pending >= SEARCH_QUEUE_LIMIT) {
      return Promise.reject(new WebError(`${this.#pending} searches are already waiting. Wait for your other searches to finish, or read pages you already know with web_fetch.`));
    }
    this.#pending += 1;
    const run = this.#queue.then(() => this.#run(query.trim(), key, signal)).finally(() => { this.#pending -= 1; });
    this.#queue = run.catch(() => undefined);
    return run;
  }

  #breaker(id: string): Breaker {
    let breaker = this.#breakers.get(id);
    if (!breaker) this.#breakers.set(id, (breaker = new Breaker()));
    return breaker;
  }

  async #run(query: string, key: string, outer?: AbortSignal): Promise<SearchAnswer> {
    const deadline = AbortSignal.timeout(SEARCH_DEADLINE_MS);
    const signal = outer ? AbortSignal.any([outer, deadline]) : deadline;
    const context: SearchContext = { deps: this.#deps, renderer: this.#renderer, env: this.#env, signal };
    const attempts: Attempt[] = [];
    let emptyFrom: string | null = null;
    for (const engine of this.#engines) {
      if (signal.aborted) break;
      if (!engine.available(context)) continue;
      const breaker = this.#breaker(engine.id);
      const cooling = breaker.waitMs(this.#deps.now());
      if (cooling > 0) {
        attempts.push({ engine: engine.label, outcome: 'cooling', detail: `${breaker.reason || 'recent failures'}; back in ${seconds(cooling)}` });
        continue;
      }
      const wait = (this.#lastAt.get(engine.id) ?? 0) + engine.gapMs(context) - this.#deps.now();
      if (wait > 0) await this.#deps.sleep(wait);
      if (outer?.aborted) throw outer.reason ?? new Error('aborted');
      this.#lastAt.set(engine.id, this.#deps.now());
      try {
        const results = await engine.search(query, context);
        breaker.success();
        if (!results.length) {
          emptyFrom ??= engine.label;
          attempts.push({ engine: engine.label, outcome: 'empty', detail: 'no results' });
          continue;
        }
        const answer = { results, engine: engine.label };
        if (this.#cache.size >= SEARCH_CACHE_SIZE) this.#cache.delete(this.#cache.keys().next().value as string);
        this.#cache.set(key, { at: this.#deps.now(), answer });
        return answer;
      } catch (error) {
        if (outer?.aborted) throw error;
        if (!(error instanceof WebError)) throw error;
        const blocked = error instanceof SearchBlocked;
        breaker.fail(this.#deps.now(), blocked ? 'blocked' : 'error', error.message);
        attempts.push({ engine: engine.label, outcome: blocked ? 'blocked' : 'failed', detail: error.message });
      }
    }
    if (outer?.aborted) throw outer.reason ?? new Error('aborted');
    // One engine understood the question and found nothing: that is an answer, not a failure.
    if (emptyFrom && !attempts.some((attempt) => attempt.outcome === 'blocked' || attempt.outcome === 'failed')) {
      return { results: [], engine: emptyFrom };
    }
    throw new WebError(this.#failureMessage(attempts, signal.aborted));
  }

  #failureMessage(attempts: Attempt[], timedOut: boolean): string {
    const now = this.#deps.now();
    const soonest = Math.min(...this.#engines.filter((engine) => this.#breaker(engine.id).waitMs(now) > 0).map((engine) => this.#breaker(engine.id).waitMs(now)));
    const tried = attempts.length
      ? attempts.map((attempt) => `${attempt.engine}: ${attempt.outcome === 'cooling' ? `cooling down (${attempt.detail})` : `${attempt.outcome} (${attempt.detail})`}`).join('; ')
      : 'no search engine is configured';
    const retry = Number.isFinite(soonest) ? ` An engine is usable again in about ${seconds(soonest)}.` : '';
    const browser = this.#renderer.available() ? '' : ' (The desktop app searches through a hidden browser, which is harder to block; this engine runs without it.)';
    return `Web search is unavailable right now${timedOut ? ' (it ran out of time)' : ''}. Tried: ${tried}.${retry} `
      + 'Do not repeat the query immediately. Instead use web_fetch on a page you can name (the project docs, a GitHub repository or issue, '
      + 'https://en.wikipedia.org/w/index.php?search=<terms>), or answer from what you know and say that it was not checked online.'
      + `${browser} Setting BRAVE_SEARCH_API_KEY or TAVILY_API_KEY makes search dependable.`;
  }
}

export const sharedSearcher = new WebSearcher();

export function formatSearchResults(query: string, results: SearchResult[], limit: number, engine?: string): string {
  if (!results.length) return `No results for "${query}"${engine ? ` (searched with ${engine})` : ''}. Try fewer or different words.`;
  const lines = results.slice(0, limit).map((result, index) =>
    `${index + 1}. ${result.title}\n   ${result.url}${result.snippet ? `\n   ${result.snippet}` : ''}`);
  const via = engine ? ` via ${engine}` : '';
  return `Search results for "${query}"${via} (${Math.min(limit, results.length)} of ${results.length}). Read a page with web_fetch. ${UNTRUSTED}\n\n${lines.join('\n\n')}`;
}
