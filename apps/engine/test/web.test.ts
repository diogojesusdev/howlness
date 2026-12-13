import { describe, expect, it } from 'vitest';
import { classify } from '../src/pi/permissions.js';
import { DEFAULT_POLICY } from '../src/config.js';
import { createCustomTools, type ToolHost } from '../src/pi/tools.js';
import {
  WEB_TOOLS,
  decodeEntities,
  fetchPageText,
  htmlToText,
  isPrivateAddress,
  type WebDeps,
} from '../src/web.js';

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function deps(handler: Handler, lookup: Record<string, string[]> = {}): WebDeps & { calls: Array<{ url: string; init?: RequestInit }>; clock: { now: number; slept: number[] } } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const clock = { now: 1_000_000, slept: [] as number[] };
  return {
    calls,
    clock,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      return handler(url, init);
    }) as typeof fetch,
    lookup: async (host) => lookup[host] ?? ['93.184.216.34'],
    now: () => clock.now,
    sleep: async (ms) => { clock.slept.push(ms); clock.now += ms; },
  };
}

const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });

describe('addresses', () => {
  it('flags loopback, private, link-local and shared ranges', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', 'not-an-ip']) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
  });

  it('lets public addresses through', () => {
    for (const address of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });
});

describe('htmlToText', () => {
  it('keeps the readable content, headings, lists and links, and drops scripts and chrome', () => {
    const { title, text } = htmlToText(
      '<html><head><title>My &amp; Page</title><style>p{}</style></head><body><nav>Menu</nav>'
      + '<script>alert(1)</script><h1>Hello</h1><p>See <a href="/docs">the docs</a> and <a href="#top">top</a>.</p>'
      + '<ul><li>one</li><li>two</li></ul><footer>Copyright</footer></body></html>',
      'https://example.com/a/b',
    );
    expect(title).toBe('My & Page');
    expect(text).toContain('# Hello');
    expect(text).toContain('See [the docs](https://example.com/docs) and top.');
    expect(text).toContain('- one\n- two');
    expect(text).not.toMatch(/alert|Menu|Copyright|p\{\}/);
  });

  it('prefers the main element when the page has a substantial one', () => {
    const main = `<main><p>${'real content '.repeat(60)}</p></main>`;
    const { text } = htmlToText(`<body><div>sidebar noise</div>${main}</body>`, 'https://example.com/');
    expect(text).toContain('real content');
    expect(text).not.toContain('sidebar noise');
  });

  it('decodes named and numeric entities and ignores unknown ones', () => {
    expect(decodeEntities('a&nbsp;b &lt;c&gt; &#65;&#x42; &unknown; &#0;')).toBe('a b <c> AB &unknown; &#0;');
  });
});

describe('web_fetch', () => {
  it('reads a page as text with a header that marks it untrusted', async () => {
    const d = deps(() => html('<title>T</title><body><p>Hello world</p></body>'));
    const out = await fetchPageText('https://example.com/x', {}, d);
    expect(out).toMatch(/^T — https:\/\/example\.com\/x \(HTTP 200, characters 0-11 of 11\)\./);
    expect(out).toMatch(/untrusted web content/);
    expect(out.endsWith('Hello world')).toBe(true);
  });

  it('pages through long text with offset and says where to continue', async () => {
    const d = deps(() => new Response('x'.repeat(250), { headers: { 'content-type': 'text/plain' } }));
    const first = await fetchPageText('https://example.com/t.txt', { maxChars: 100 }, d);
    expect(first).toContain('characters 0-100 of 250');
    expect(first).toContain('call web_fetch again with offset 100');
    const second = await fetchPageText('https://example.com/t.txt', { offset: 200, maxChars: 100 }, d);
    expect(second).toContain('characters 200-250 of 250');
    expect(second).not.toContain('More follows');
  });

  it('refuses private targets before any request is made', async () => {
    const d = deps(() => html('secret'), { 'intranet.example.com': ['10.0.0.5'], 'rebind.example.com': ['93.184.216.34', '127.0.0.1'] });
    for (const url of ['http://localhost:8787/api/x', 'http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data', 'http://intranet.example.com/', 'http://rebind.example.com/', 'http://printer.local/', 'file:///etc/passwd', 'ftp://example.com/', 'http://user:pw@example.com/']) {
      await expect(fetchPageText(url, {}, d), url).rejects.toThrow();
    }
    expect(d.calls).toEqual([]);
  });

  it('checks every redirect hop, not only the first link', async () => {
    const d = deps((url) => url === 'https://example.com/go'
      ? new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8787/api/secret' } })
      : html('secret'));
    await expect(fetchPageText('https://example.com/go', {}, d)).rejects.toThrow(/not a public website/);
    expect(d.calls.map((call) => call.url)).toEqual(['https://example.com/go']);
  });

  it('follows a public redirect and gives up on a loop', async () => {
    const ok = deps((url) => url.endsWith('/old')
      ? new Response(null, { status: 301, headers: { location: '/new' } })
      : html('<p>moved here</p>'));
    expect(await fetchPageText('https://example.com/old', {}, ok)).toContain('moved here');
    expect(ok.calls.map((call) => call.url)).toEqual(['https://example.com/old', 'https://example.com/new']);

    const loop = deps(() => new Response(null, { status: 302, headers: { location: '/again' } }));
    await expect(fetchPageText('https://example.com/again', {}, loop)).rejects.toThrow(/Too many redirects/);
  });

  it('reports HTTP errors, binary types and empty pages in words', async () => {
    await expect(fetchPageText('https://example.com/', {}, deps(() => html('nope', 404)))).rejects.toThrow(/HTTP 404/);
    await expect(fetchPageText('https://example.com/a.pdf', {}, deps(() => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } })))).rejects.toThrow(/application\/pdf/);
    expect(await fetchPageText('https://example.com/', {}, deps(() => html('<script>app()</script>')))).toMatch(/no readable text/);
  });

  it('reports an unreachable host without leaking a stack', async () => {
    const d = deps(() => { throw new TypeError('fetch failed'); });
    await expect(fetchPageText('https://example.com/', {}, d)).rejects.toThrow(/Could not reach example\.com: fetch failed/);
  });
});

describe('web tools as agent tools', () => {
  const [search, fetchTool] = WEB_TOOLS;

  it('answer failures as text the agent can read', async () => {
    expect(await search!.run({})).toBe('Error: web_search needs a query.');
    expect(await fetchTool!.run({})).toBe('Error: web_fetch needs a url.');
    expect(await fetchTool!.run({ url: 'http://127.0.0.1:8787/api/sessions' })).toMatch(/^Error: 127\.0\.0\.1 is not a public website/);
    expect(await fetchTool!.run({ url: 'not a url' })).toMatch(/^Error: "not a url" is not a valid link/);
  });

  it('every PI session gets both, and neither needs an approval card', () => {
    const names = createCustomTools({} as ToolHost).map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['web_search', 'web_fetch']));
    for (const name of ['web_search', 'web_fetch']) {
      expect(classify(name, { query: 'x', url: 'https://example.com' }, { ...DEFAULT_POLICY, mode: 'safe' }, new Set())).toBe('allow');
    }
  });
});
