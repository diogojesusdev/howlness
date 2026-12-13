import {
  UNTRUSTED,
  WebError,
  decodeEntities,
  defaultDeps,
  request,
  squash,
  stripTags,
  type WebDeps,
} from './web-core.js';
import { formatSearchResults, sharedSearcher, SEARCH_DEFAULT_RESULTS, SEARCH_MAX_RESULTS } from './web-search.js';

export { WebError, decodeEntities, isPrivateAddress, type WebDeps } from './web-core.js';
export { SEARCH_DEFAULT_RESULTS, SEARCH_MAX_RESULTS, formatSearchResults, WebSearcher, parseSearchResults, unwrapResultLink, type SearchResult } from './web-search.js';

/**
 * Web access for agents without an API key: `web_fetch` reads a page as text, `web_search` searches through a chain of
 * engines (web-search.ts). Both backends get them: PI sessions as custom tools (`pi/tools.ts`), Copilot CLI sessions over
 * the engine's MCP endpoint. Only public http(s) hosts are reachable (every redirect hop is checked), and what comes
 * back is untrusted text, so every answer says so.
 */

export const FETCH_DEFAULT_CHARS = 20_000;
export const FETCH_MAX_CHARS = 100_000;


/** A readable text rendering of a page: the main content, links kept as markdown, no scripts or styling. */
export function htmlToText(html: string, baseUrl: string): { title: string; text: string } {
  const title = squash(stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ''));
  let body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|template|iframe|canvas|head|title)\b[\s\S]*?<\/\1\s*>/gi, '');
  const main = /<(main|article)\b[^>]*>([\s\S]*)<\/\1\s*>/i.exec(body);
  if (main && main[2]!.length > 500) body = main[2]!;
  else body = body.replace(/<(nav|footer|aside|form)\b[\s\S]*?<\/\1\s*>/gi, '');

  body = body
    .replace(/<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi, (_whole, a: string | undefined, b: string | undefined, inner: string) => {
      const label = squash(stripTags(inner));
      const href = decodeEntities(a ?? b ?? '').trim();
      if (!label) return '';
      if (!href || href.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(href)) return label;
      try {
        return `[${label}](${new URL(href, baseUrl).href})`;
      } catch {
        return label;
      }
    })
    .replace(/<h([1-6])\b[^>]*>/gi, (_whole, level: string) => `\n\n${'#'.repeat(Number(level))} `)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|tr|ul|ol|table|h[1-6]|blockquote|pre|figure|dl|dd|dt)\s*>/gi, '\n\n')
    .replace(/<\/(td|th)\s*>/gi, ' | ');
  const text = stripTags(body)
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text };
}

// ----------------------------------------------------------------- fetch

const TEXT_TYPES = /^(text\/|application\/(json|xml|xhtml\+xml|javascript|x-yaml|yaml|rss\+xml|atom\+xml|ld\+json))|\+(json|xml)$/;

export async function fetchPageText(
  url: string,
  input: { offset?: number; maxChars?: number } = {},
  deps: WebDeps = defaultDeps,
  signal?: AbortSignal,
): Promise<string> {
  const offset = Number.isFinite(input.offset) ? Math.max(0, Math.floor(input.offset as number)) : 0;
  const maxChars = Number.isFinite(input.maxChars) && (input.maxChars as number) > 0
    ? Math.min(FETCH_MAX_CHARS, Math.floor(input.maxChars as number))
    : FETCH_DEFAULT_CHARS;
  const page = await request(url, {}, deps, signal);
  if (page.status >= 400) throw new WebError(`${page.url} answered HTTP ${page.status}.`);
  if (page.contentType && !TEXT_TYPES.test(page.contentType)) {
    throw new WebError(`${page.url} is ${page.contentType}, which web_fetch cannot read as text (it reads web pages, JSON, XML and plain text).`);
  }
  const isHtml = !page.contentType || /html/.test(page.contentType);
  const { title, text } = isHtml ? htmlToText(page.body, page.url) : { title: '', text: page.body.trim() };
  if (!text) return `${page.url} returned no readable text (it may need JavaScript to show its content).`;
  const slice = text.slice(offset, offset + maxChars);
  const end = offset + slice.length;
  const more = end < text.length ? ` More follows: call web_fetch again with offset ${end}.` : '';
  const header = `${title ? `${title} — ` : ''}${page.url} (HTTP ${page.status}, characters ${offset}-${end} of ${text.length}).${more} ${UNTRUSTED}`;
  return `${header}\n\n${slice}`;
}

// ------------------------------------------------------------------ tools

export interface WebToolSpec {
  name: 'web_search' | 'web_fetch';
  label: string;
  description: string;
  promptSnippet: string;
  properties: Record<string, { type: string; description: string }>;
  required: string[];
  run(params: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

/** A failure the agent can act on is an answer; anything else (a cancelled turn, a bug) still throws. */
async function answerOrFail(work: () => Promise<string>): Promise<string> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof WebError) return `Error: ${error.message}`;
    throw error;
  }
}

export const WEB_TOOLS: WebToolSpec[] = [
  {
    name: 'web_search',
    label: 'Search the web',
    description:
      'Search the web (no account needed) and get the top results: title, link and a snippet each. Use it for anything '
      + 'you cannot know from the repo or your training: current facts, library or API documentation, error messages, versions. '
      + 'Write a short keyword query, not a sentence; search again with other words when the results miss. The snippets are '
      + 'rarely enough: read the best pages with web_fetch. Several search engines back it, so a failure is usually temporary: '
      + 'the error says what was tried and what to do. Results are cached for ten minutes and searches are spaced out, so do not '
      + 'repeat the same query or fire many at once.',
    promptSnippet: 'web_search: search the web (top results with links and snippets); then web_fetch the pages worth reading.',
    properties: {
      query: { type: 'string', description: 'Keywords to search for, e.g. "vitest 5 fake timers api".' },
      max_results: { type: 'number', description: `How many results to list (default ${SEARCH_DEFAULT_RESULTS}, at most ${SEARCH_MAX_RESULTS}).` },
    },
    required: ['query'],
    run: (params, signal) => answerOrFail(async () => {
      const query = typeof params.query === 'string' ? params.query.trim() : '';
      if (!query) throw new WebError('web_search needs a query.');
      const limit = Math.min(SEARCH_MAX_RESULTS, Math.max(1, Math.floor(num(params.max_results) ?? SEARCH_DEFAULT_RESULTS)));
      const answer = await sharedSearcher.search(query, signal);
      return formatSearchResults(query, answer.results, limit, answer.engine);
    }),
  },
  {
    name: 'web_fetch',
    label: 'Read a web page',
    description:
      'Fetch a public web page (or a JSON, XML or plain-text file) and read it as text: the main content with links kept as '
      + `markdown. ${FETCH_DEFAULT_CHARS} characters by default, at most ${FETCH_MAX_CHARS}; the answer says where to continue `
      + 'with offset. Only public http(s) sites are reachable (not localhost or the local network), it cannot run JavaScript or log '
      + 'in, and it cannot read PDFs or images. To see a page of the app being developed, use the UI tools instead.',
    promptSnippet: 'web_fetch: read a public web page or text file by URL (markdown text; offset reads further).',
    properties: {
      url: { type: 'string', description: 'The full http(s) link, e.g. one from web_search.' },
      offset: { type: 'number', description: 'Start at this character, to read on where the last read stopped.' },
      max_chars: { type: 'number', description: `How many characters (default ${FETCH_DEFAULT_CHARS}, at most ${FETCH_MAX_CHARS}).` },
    },
    required: ['url'],
    run: (params, signal) => answerOrFail(async () => {
      const url = typeof params.url === 'string' ? params.url.trim() : '';
      if (!url) throw new WebError('web_fetch needs a url.');
      return fetchPageText(url, { offset: num(params.offset), maxChars: num(params.max_chars) }, defaultDeps, signal);
    }),
  },
];
