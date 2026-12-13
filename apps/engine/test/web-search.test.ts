import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Breaker,
  DEFAULT_ENGINES,
  SearchBlocked,
  WebSearcher,
  assertRelevant,
  formatSearchResults,
  parseBingResults,
  parseMojeekResults,
  parseSearchResults,
  parseStartpageResults,
  unwrapBingLink,
  unwrapResultLink,
  type SearchEngine,
  type SearchResult,
} from '../src/web-search.js';
import { BridgeRenderer, type PageRenderer, type RenderedPage } from '../src/web-render.js';
import { WebError, type WebDeps } from '../src/web-core.js';

const DDG_PAGE = `
<div class="results">
  <div class="result results_links web-result">
    <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs%3Fa%3D1%26b%3D2&amp;rut=abc">Example &amp; Docs</a></h2>
    <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com">The <b>official</b> docs.</a>
  </div>
  <div class="result result--ad">
    <a class="result__a" href="https://duckduckgo.com/y.js?ad_provider=x&amp;u3=https%3A%2F%2Fads.example">Sponsored</a>
  </div>
  <div class="result results_links web-result">
    <h2 class="result__title"><a class="result__a" rel="nofollow" href="https://direct.example.org/page">Direct link</a></h2>
    <a class="result__snippet">Second snippet</a>
  </div>
</div>`;

// Shapes taken from live pages (Bing wraps the target in u=a1<base64url>; Startpage links straight to the page).
const BING_PAGE = `
<ol id="b_results">
<li class="b_algo" data-id iid=SERP.5330><div class="b_tpcn"><a class="tilk" href="https://www.bing.com/ck/a?!&amp;&amp;p=1&amp;u=a1aHR0cHM6Ly92aXRlc3QuZGV2L2d1aWRlL21vY2tpbmcvdGltZXJz&amp;ntb=1">icon</a></div>
<h2><a target="_blank" href="https://www.bing.com/ck/a?!&amp;&amp;p=1&amp;u=a1aHR0cHM6Ly92aXRlc3QuZGV2L2d1aWRlL21vY2tpbmcvdGltZXJz&amp;ntb=1"><strong>Timers</strong> | Vitest</a></h2>
<div class="b_caption"><p class="b_lineclamp2">By default, fake timers only move when you advance them &hellip;<a class="b_algoReadMore" href="https://www.bing.com/ck/a?u=a1">Read more</a></p></div></li>
<li class="b_algo"><h2><a href="https://direct.example.org/a">Plain link</a></h2><div class="b_caption"><p>No wrapper here</p></div></li>
<li class="b_ad"><h2><a href="https://ads.example">An ad</a></h2></li>
</ol>`;

const STARTPAGE_PAGE = `
<div class="result css-o7z8sj"><div class="upper"><a class="result-link css-1ixh9fn" href="https://vitest.dev/guide/mocking/timers" target="_blank"><span>https://vitest.dev</span></a></div>
<a class="result-title result-link css-xebpag" href="https://vitest.dev/guide/mocking/timers" target="_blank" rel="noopener nofollow noreferrer"><h2 class="wgl-title css-1tv3bk2">Timers - Vitest</h2></a>
<p class="description css-vtbl2r">19 Oct 2026 <b>...</b> When we test code that involves timeouts, we can speed up our tests.</p></div>
<div class="result"><a class="result-title result-link" href="https://www.startpage.com/sp/ad"><h2>Startpage own</h2></a></div>
<div class="result"><a class="result-title result-link" href="https://vitest.dev/config/faketimers"><h2 class="wgl-title">fakeTimers | Config</h2></a><p class="description">Options for fake timers.</p></div>`;

const MOJEEK_PAGE = `<ul class="results-standard"><li><a class="ob" href="https://x.example/a"><h2><a class="title" href="https://x.example/a">Mojeek <b>title</b></a></h2></a><p class="s">A &amp; snippet</p></li></ul>`;

const ok = (results: SearchResult[]) => async () => results;
const hit = (n: number): SearchResult => ({ title: `Result ${n} about vitest`, url: `https://example.com/${n}`, snippet: 'snippet' });

interface Clock { now: number; slept: number[] }

function deps(handler: (url: string, init?: RequestInit) => Response | Promise<Response> = () => new Response('', { status: 500 })): WebDeps & { calls: string[]; clock: Clock } {
  const calls: string[] = [];
  const clock: Clock = { now: 1_000_000, slept: [] };
  return {
    calls,
    clock,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push(String(input));
      return handler(String(input), init);
    }) as typeof fetch,
    lookup: async () => ['93.184.216.34'],
    now: () => clock.now,
    sleep: async (ms) => { clock.slept.push(ms); clock.now += ms; },
  };
}

function engine(id: string, search: SearchEngine['search'], available = true): SearchEngine & { calls: number } {
  const state = { calls: 0 };
  return {
    id,
    label: id.toUpperCase(),
    available: () => available,
    gapMs: () => 1_000,
    search: (query, context) => { state.calls += 1; return search(query, context); },
    get calls() { return state.calls; },
  };
}

const noBrowser: PageRenderer = { available: () => false, render: async () => { throw new WebError('no browser'); } };

function browser(handler: (url: string) => Partial<RenderedPage> | Promise<Partial<RenderedPage>>): PageRenderer & { urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    available: () => true,
    render: async (url) => {
      urls.push(url);
      return { url, status: 200, html: '', title: '', ...(await handler(url)) };
    },
  };
}

describe('result parsing', () => {
  it('unwraps DuckDuckGo redirect links and drops ads', () => {
    expect(unwrapResultLink('//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&amp;rut=z')).toBe('https://example.com/a?b=1');
    expect(unwrapResultLink('https://direct.example.org/page')).toBe('https://direct.example.org/page');
    expect(unwrapResultLink('https://duckduckgo.com/y.js?u3=https%3A%2F%2Fads.example')).toBeNull();
    expect(unwrapResultLink('javascript:alert(1)')).toBeNull();
  });

  it('parses DuckDuckGo titles, links and snippets', () => {
    expect(parseSearchResults(DDG_PAGE)).toEqual([
      { title: 'Example & Docs', url: 'https://example.com/docs?a=1&b=2', snippet: 'The official docs.' },
      { title: 'Direct link', url: 'https://direct.example.org/page', snippet: 'Second snippet' },
    ]);
  });

  it('decodes the target out of a Bing tracking link', () => {
    expect(unwrapBingLink('https://www.bing.com/ck/a?!&amp;&amp;p=1&amp;u=a1aHR0cHM6Ly92aXRlc3QuZGV2L2d1aWRlL21vY2tpbmcvdGltZXJz&amp;ntb=1')).toBe('https://vitest.dev/guide/mocking/timers');
    expect(unwrapBingLink('https://direct.example.org/x')).toBe('https://direct.example.org/x');
    expect(unwrapBingLink('https://www.bing.com/search?q=x')).toBeNull();
  });

  it('parses Bing results, keeps plain links, and skips ads and the read-more link', () => {
    expect(parseBingResults(BING_PAGE)).toEqual([
      { title: 'Timers | Vitest', url: 'https://vitest.dev/guide/mocking/timers', snippet: 'By default, fake timers only move when you advance them …' },
      { title: 'Plain link', url: 'https://direct.example.org/a', snippet: 'No wrapper here' },
    ]);
  });

  it('parses Startpage results and skips its own links', () => {
    expect(parseStartpageResults(STARTPAGE_PAGE)).toEqual([
      { title: 'Timers - Vitest', url: 'https://vitest.dev/guide/mocking/timers', snippet: '19 Oct 2026 ... When we test code that involves timeouts, we can speed up our tests.' },
      { title: 'fakeTimers | Config', url: 'https://vitest.dev/config/faketimers', snippet: 'Options for fake timers.' },
    ]);
  });

  it('parses Mojeek results', () => {
    expect(parseMojeekResults(MOJEEK_PAGE)).toEqual([{ title: 'Mojeek title', url: 'https://x.example/a', snippet: 'A & snippet' }]);
  });

  it('formats a numbered list, names the engine, caps it, and says when nothing matched', () => {
    const results = parseSearchResults(DDG_PAGE);
    const text = formatSearchResults('example docs', results, 1, 'Startpage');
    expect(text).toContain('via Startpage (1 of 2)');
    expect(text).toContain('1. Example & Docs\n   https://example.com/docs?a=1&b=2\n   The official docs.');
    expect(text).not.toContain('Direct link');
    expect(text).toMatch(/untrusted web content/);
    expect(formatSearchResults('zzz', [], 5)).toMatch(/^No results for "zzz"/);
  });
});

describe('decoy results', () => {
  it('accepts results that mention a query word and rejects a page where none does', () => {
    expect(assertRelevant('Bing', 'vitest fake timers', [hit(1)])).toHaveLength(1);
    expect(() => assertRelevant('Bing', 'vitest fake timers', [{ title: 'Older women fun', url: 'https://xnxx.example/search', snippet: '' }])).toThrow(SearchBlocked);
    // Short or empty queries cannot be judged.
    expect(assertRelevant('Bing', 'ai', [{ title: 'zzz', url: 'https://a.example', snippet: '' }])).toHaveLength(1);
  });
});

describe('Breaker', () => {
  it('stays closed for one error, opens after two, and doubles the wait when it fails again', () => {
    const breaker = new Breaker();
    breaker.fail(0, 'error', 'boom');
    expect(breaker.waitMs(0)).toBe(0);
    breaker.fail(0, 'error', 'boom');
    const first = breaker.waitMs(0);
    expect(first).toBeGreaterThan(0);
    breaker.fail(first, 'error', 'boom');
    expect(breaker.waitMs(first)).toBe(first * 2);
    breaker.success();
    expect(breaker.waitMs(first)).toBe(0);
  });

  it('opens at once for a block, with a longer wait that is capped', () => {
    const breaker = new Breaker();
    breaker.fail(0, 'blocked', 'limited');
    expect(breaker.waitMs(0)).toBe(60_000);
    for (let i = 0; i < 10; i += 1) breaker.fail(0, 'blocked', 'limited');
    expect(breaker.waitMs(0)).toBe(15 * 60_000);
    expect(breaker.waitMs(15 * 60_000)).toBe(0);
  });
});

describe('WebSearcher chain', () => {
  it('uses the first engine that answers and names it', async () => {
    const a = engine('a', ok([hit(1)]));
    const b = engine('b', ok([hit(2)]));
    const answer = await new WebSearcher({ deps: deps(), engines: [a, b], renderer: noBrowser, env: {} }).search('vitest');
    expect(answer).toEqual({ results: [hit(1)], engine: 'A' });
    expect(b.calls).toBe(0);
  });

  it('moves on from a blocked engine, remembers it, and does not ask it again while it cools down', async () => {
    const d = deps();
    const a = engine('a', async () => { throw new SearchBlocked('limiting automated searches'); });
    const b = engine('b', ok([hit(2)]));
    const searcher = new WebSearcher({ deps: d, engines: [a, b], renderer: noBrowser, env: {} });
    expect((await searcher.search('first')).engine).toBe('B');
    expect((await searcher.search('second')).engine).toBe('B');
    expect(a.calls).toBe(1);
    expect(searcher.status().find((entry) => entry.id === 'a')!.waitMs).toBeGreaterThan(0);
    // The engine comes back once its wait is over.
    d.clock.now += 61_000;
    await searcher.search('third');
    expect(a.calls).toBe(2);
  });

  it('retries nothing on one plain error but gives up on an engine after two', async () => {
    const a = engine('a', async () => { throw new WebError('boom'); });
    const b = engine('b', ok([hit(2)]));
    const searcher = new WebSearcher({ deps: deps(), engines: [a, b], renderer: noBrowser, env: {} });
    await searcher.search('one');
    await searcher.search('two');
    await searcher.search('three');
    expect(a.calls).toBe(2);
  });

  it('serves a repeated query from the cache and spaces requests to one engine out', async () => {
    const d = deps();
    const a = engine('a', ok([hit(1)]));
    const searcher = new WebSearcher({ deps: d, engines: [a], renderer: noBrowser, env: {} });
    await searcher.search('first');
    await searcher.search('  First ');
    expect(a.calls).toBe(1);
    await searcher.search('second');
    expect(a.calls).toBe(2);
    expect(d.clock.slept).toEqual([1_000]);
  });

  it('forgets cached answers after ten minutes, and never caches a failure', async () => {
    const d = deps();
    let broken = true;
    const a = engine('a', async () => { if (broken) throw new SearchBlocked('nope'); return [hit(1)]; });
    const searcher = new WebSearcher({ deps: d, engines: [a], renderer: noBrowser, env: {} });
    await expect(searcher.search('q')).rejects.toThrow(/unavailable/);
    broken = false;
    d.clock.now += 61_000;
    expect((await searcher.search('q')).results).toHaveLength(1);
    d.clock.now += 11 * 60_000;
    await searcher.search('q');
    expect(a.calls).toBe(3);
  });

  it('treats an engine that understood the query and found nothing as an answer', async () => {
    const a = engine('a', ok([]));
    const answer = await new WebSearcher({ deps: deps(), engines: [a], renderer: noBrowser, env: {} }).search('zzzzqqq');
    expect(answer).toEqual({ results: [], engine: 'A' });
  });

  it('keeps looking after an empty answer when another engine failed, and skips unavailable engines', async () => {
    const skipped = engine('skipped', ok([hit(9)]), false);
    const empty = engine('empty', ok([]));
    const good = engine('good', ok([hit(3)]));
    const answer = await new WebSearcher({ deps: deps(), engines: [skipped, empty, good], renderer: noBrowser, env: {} }).search('vitest');
    expect(answer.engine).toBe('GOOD');
    expect(skipped.calls).toBe(0);
  });

  it('fails fast without touching an engine when all are cooling down, and says what to do', async () => {
    const a = engine('a', async () => { throw new SearchBlocked('DuckDuckGo is limiting automated searches'); });
    const searcher = new WebSearcher({ deps: deps(), engines: [a], renderer: noBrowser, env: {} });
    await expect(searcher.search('q1')).rejects.toThrow(/A: blocked \(DuckDuckGo is limiting/);
    const second = searcher.search('q2');
    await expect(second).rejects.toThrow(/A: cooling down/);
    await expect(second).rejects.toThrow(/usable again in about 1 min|usable again in about 60 s/);
    await expect(second).rejects.toThrow(/web_fetch on a page you can name/);
    await expect(second).rejects.toThrow(/BRAVE_SEARCH_API_KEY or TAVILY_API_KEY/);
    expect(a.calls).toBe(1);
  });

  it('mentions the hidden browser only when it is missing', async () => {
    const a = engine('a', async () => { throw new SearchBlocked('x'); });
    const without = new WebSearcher({ deps: deps(), engines: [a], renderer: noBrowser, env: {} });
    await expect(without.search('q')).rejects.toThrow(/desktop app searches through a hidden browser/);
    const withBrowser = new WebSearcher({ deps: deps(), engines: [engine('b', async () => { throw new SearchBlocked('x'); })], renderer: browser(() => ({})), env: {} });
    await expect(withBrowser.search('q')).rejects.not.toThrow(/hidden browser/);
  });

  it('runs searches one at a time and refuses a runaway queue', async () => {
    const order: string[] = [];
    const release: Array<() => void> = [];
    const slow = engine('slow', (query) => new Promise<SearchResult[]>((resolve) => {
      order.push(`start ${query}`);
      release.push(() => { order.push(`end ${query}`); resolve([hit(1)]); });
    }));
    const searcher = new WebSearcher({ deps: deps(), engines: [slow], renderer: noBrowser, env: {} });
    const first = searcher.search('one');
    const second = searcher.search('two');
    await vi.waitFor(() => expect(release).toHaveLength(1));
    expect(order).toEqual(['start one']);
    release[0]!();
    await first;
    await vi.waitFor(() => expect(release).toHaveLength(2));
    release[1]!();
    await second;
    expect(order).toEqual(['start one', 'end one', 'start two', 'end two']);

    const stuck = new WebSearcher({ deps: deps(), engines: [engine('stuck', () => new Promise<SearchResult[]>(() => undefined))], renderer: noBrowser, env: {} });
    const waiting = Array.from({ length: 16 }, (_, index) => { const p = stuck.search(`q${index}`); p.catch(() => undefined); return p; });
    await expect(stuck.search('one too many')).rejects.toThrow(/16 searches are already waiting/);
    expect(waiting).toHaveLength(16);
  });

  it('stops when the turn is cancelled instead of trying the next engine', async () => {
    const controller = new AbortController();
    const a = engine('a', async () => { controller.abort(); throw new Error('aborted'); });
    const b = engine('b', ok([hit(1)]));
    await expect(new WebSearcher({ deps: deps(), engines: [a, b], renderer: noBrowser, env: {} }).search('q', controller.signal)).rejects.toThrow();
    expect(b.calls).toBe(0);
  });
});

describe('the default engine chain', () => {
  const search = (searcher: WebSearcher, query = 'vitest fake timers') => searcher.search(query);
  const DDG_BLOCK = '<div class="anomaly-modal">Unfortunately, bots use DuckDuckGo too.</div>';

  it('reads Bing over plain HTTP without the hidden browser, and without Startpage, which needs it', async () => {
    const d = deps((url) => (url.includes('bing.com') ? new Response(BING_PAGE, { status: 200 }) : new Response('', { status: 500 })));
    const answer = await search(new WebSearcher({ deps: d, renderer: noBrowser, env: {} }));
    expect(answer.engine).toBe('Bing');
    expect(answer.results[0]!.url).toBe('https://vitest.dev/guide/mocking/timers');
    expect(d.calls).toHaveLength(1);
    expect(d.calls[0]).toContain('bing.com/search?q=vitest%20fake%20timers');
  });

  it('prefers the hidden browser and Startpage when the shell offers one', async () => {
    const view = browser((url) => ({ html: url.includes('startpage.com') ? STARTPAGE_PAGE : '' }));
    const d = deps();
    const answer = await search(new WebSearcher({ deps: d, renderer: view, env: {} }));
    expect(answer.engine).toBe('Startpage');
    expect(view.urls).toEqual(['https://www.startpage.com/do/search?q=vitest%20fake%20timers']);
    expect(d.calls).toEqual([]);
  });

  it('falls back to plain HTTP for an engine when the browser window fails, and records a block from the browser page', async () => {
    const view = browser((url) => {
      if (url.includes('startpage.com')) return { html: '<title>Just a moment...</title>' };
      throw new WebError('the window crashed');
    });
    const d = deps((url) => (url.includes('bing.com') ? new Response(BING_PAGE) : new Response('', { status: 500 })));
    const searcher = new WebSearcher({ deps: d, renderer: view, env: {} });
    const answer = await search(searcher);
    expect(answer.engine).toBe('Bing');
    expect(d.calls[0]).toContain('bing.com');
    expect(searcher.status().find((entry) => entry.id === 'startpage')!.waitMs).toBeGreaterThan(0);
  });

  it('treats a Bing page of unrelated results as a block and goes on to the next engine', async () => {
    const decoys = '<li class="b_algo"><h2><a href="https://www.xnxx.com/search/older-women-fun">Older women fun</a></h2></li>';
    const d = deps((url) => {
      if (url.includes('bing.com')) return new Response(decoys);
      if (url.includes('duckduckgo.com')) return new Response(DDG_PAGE.replace(/Example/g, 'Vitest'));
      return new Response('', { status: 500 });
    });
    const searcher = new WebSearcher({ deps: d, renderer: noBrowser, env: {} });
    const answer = await search(searcher);
    expect(answer.engine).toBe('DuckDuckGo');
    expect(searcher.status().find((entry) => entry.id === 'bing')!.reason).toMatch(/do not match the query/);
  });

  it('reads DuckDuckGo block pages as blocks, not as "no results"', async () => {
    const d = deps((url) => (url.includes('duckduckgo.com') ? new Response(DDG_BLOCK, { status: 202 }) : new Response('', { status: 500 })));
    const searcher = new WebSearcher({ deps: d, engines: DEFAULT_ENGINES.filter((e) => e.id === 'duckduckgo'), renderer: noBrowser, env: {} });
    await expect(search(searcher)).rejects.toThrow(/DuckDuckGo: blocked \(DuckDuckGo answered HTTP 202/);
  });

  it('puts a Brave Search API key first, and Tavily after it', async () => {
    const d = deps((url, init) => {
      if (url.startsWith('https://api.search.brave.com/')) {
        expect((init?.headers as Record<string, string>)['x-subscription-token']).toBe('key-1');
        return Response.json({ web: { results: [{ title: 'Timers <b>API</b>', url: 'https://vitest.dev/t', description: 'docs' }, { title: 'bad', url: 'ftp://x' }] } });
      }
      return new Response('', { status: 500 });
    });
    const answer = await search(new WebSearcher({ deps: d, renderer: noBrowser, env: { BRAVE_SEARCH_API_KEY: 'key-1' } }));
    expect(answer).toEqual({ engine: 'Brave Search API', results: [{ title: 'Timers API', url: 'https://vitest.dev/t', snippet: 'docs' }] });
    expect(d.calls).toHaveLength(1);

    const tavily = deps((url, init) => {
      if (url === 'https://api.tavily.com/search') {
        expect(JSON.parse(String(init?.body)).query).toBe('vitest fake timers');
        return Response.json({ results: [{ title: 'T', url: 'https://vitest.dev/t', content: 'content' }] });
      }
      return new Response('', { status: 500 });
    });
    expect((await search(new WebSearcher({ deps: tavily, renderer: noBrowser, env: { TAVILY_API_KEY: 'k' } }))).engine).toBe('Tavily API');
  });

  it('treats a rejected API key as a block so the chain moves on', async () => {
    const d = deps((url) => (url.startsWith('https://api.search.brave.com/') ? new Response('{}', { status: 401 }) : new Response(BING_PAGE)));
    const searcher = new WebSearcher({ deps: d, renderer: noBrowser, env: { BRAVE_SEARCH_API_KEY: 'bad' } });
    expect((await search(searcher)).engine).toBe('Bing');
    expect(searcher.status().find((entry) => entry.id === 'brave-api')!.reason).toMatch(/refused the API key/);
  });

  it('ends on Wikipedia for factual topics when every scraped engine is down', async () => {
    const d = deps((url) => (url.includes('wikipedia.org')
      ? Response.json({ query: { search: [{ title: 'FIFA World Cup', snippet: 'The <span class="searchmatch">World</span> Cup' }] } })
      : new Response('', { status: 429 })));
    const answer = await search(new WebSearcher({ deps: d, renderer: noBrowser, env: {} }), 'world cup');
    expect(answer.engine).toBe('Wikipedia');
    expect(answer.results[0]).toEqual({ title: 'FIFA World Cup (Wikipedia)', url: 'https://en.wikipedia.org/wiki/FIFA_World_Cup', snippet: 'The World Cup' });
  });
});

describe('BridgeRenderer', () => {
  afterEach(() => vi.restoreAllMocks());

  it('takes the bridge address and token out of the environment and ignores anything that is not loopback', () => {
    const env: NodeJS.ProcessEnv = { HOWLNESS_WEB_BRIDGE: 'http://127.0.0.1:5000', HOWLNESS_WEB_BRIDGE_TOKEN: 'secret' };
    const renderer = new BridgeRenderer();
    expect(renderer.available()).toBe(false);
    renderer.configure(env);
    expect(renderer.available()).toBe(true);
    expect(env.HOWLNESS_WEB_BRIDGE).toBeUndefined();
    expect(env.HOWLNESS_WEB_BRIDGE_TOKEN).toBeUndefined();

    const elsewhere = new BridgeRenderer();
    elsewhere.configure({ HOWLNESS_WEB_BRIDGE: 'http://evil.example:5000', HOWLNESS_WEB_BRIDGE_TOKEN: 'secret' });
    expect(elsewhere.available()).toBe(false);
  });

  it('posts the page and wait selector with the token, and reports a failed render in words', async () => {
    const renderer = new BridgeRenderer();
    renderer.configure({ HOWLNESS_WEB_BRIDGE: 'http://127.0.0.1:5000', HOWLNESS_WEB_BRIDGE_TOKEN: 'secret' });
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, url: 'https://x.example/final', status: 200, html: '<p>hi</p>', title: 'T' }));
    expect(await renderer.render('https://x.example/', { waitFor: 'a.r' })).toEqual({ url: 'https://x.example/final', status: 200, html: '<p>hi</p>', title: 'T' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:5000/render');
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer secret');
    expect(JSON.parse(String(init!.body))).toEqual({ url: 'https://x.example/', waitFor: 'a.r' });

    fetchMock.mockResolvedValueOnce(Response.json({ ok: false, error: 'x.example did not load in 20 s' }, { status: 502 }));
    await expect(renderer.render('https://x.example/')).rejects.toThrow(/could not load the page: x\.example did not load/);
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(renderer.render('https://x.example/')).rejects.toThrow(/hidden browser did not answer \(fetch failed\)/);
  });

  it('is unavailable without a bridge', async () => {
    await expect(new BridgeRenderer().render('https://x.example/')).rejects.toThrow(/not running under the desktop app/);
  });
});
