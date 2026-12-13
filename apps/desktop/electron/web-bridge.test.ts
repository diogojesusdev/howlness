import { afterEach, describe, expect, it } from 'vitest';
import { WebBridge, isLocalHost, renderUrlProblem, shouldBlockRequest, type PageRenderer, type RenderRequest } from './web-bridge.js';

describe('which pages the hidden browser may open', () => {
  it('accepts public web pages', () => {
    for (const url of ['https://www.startpage.com/do/search?q=x', 'http://example.com/', 'https://93.184.216.34/a']) expect(renderUrlProblem(url), url).toBeNull();
  });

  it('refuses the local machine, the local network and other schemes', () => {
    for (const url of ['http://localhost:8787/api/state', 'http://127.0.0.1/', 'http://[::1]/', 'http://10.0.0.2/', 'http://192.168.1.1/', 'http://169.254.169.254/latest', 'http://printer.local/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'file:///c:/secrets', 'ftp://example.com/', 'javascript:alert(1)', 'https://user:pw@example.com/', 'not a url', 42]) {
      expect(renderUrlProblem(url), String(url)).not.toBeNull();
    }
    expect(isLocalHost('172.20.0.1')).toBe(true);
    expect(isLocalHost('172.32.0.1')).toBe(false);
  });
});

describe('what the hidden window may request', () => {
  it('loads scripts and documents from public hosts and nothing else', () => {
    expect(shouldBlockRequest({ url: 'https://www.startpage.com/do/search', resourceType: 'mainFrame' })).toBe(false);
    expect(shouldBlockRequest({ url: 'https://cdn.example.com/app.js', resourceType: 'script' })).toBe(false);
    expect(shouldBlockRequest({ url: 'https://cdn.example.com/a.png', resourceType: 'image' })).toBe(true);
    expect(shouldBlockRequest({ url: 'https://cdn.example.com/a.woff2', resourceType: 'font' })).toBe(true);
    expect(shouldBlockRequest({ url: 'http://127.0.0.1:8787/api/state', resourceType: 'xhr' })).toBe(true);
    expect(shouldBlockRequest({ url: 'http://localhost:8787/', resourceType: 'mainFrame' })).toBe(true);
    expect(shouldBlockRequest({ url: 'file:///c:/secret.txt', resourceType: 'mainFrame' })).toBe(true);
    expect(shouldBlockRequest({ url: 'app://howlness/index.html' })).toBe(true);
    expect(shouldBlockRequest({ url: 'data:text/html,hi', resourceType: 'subFrame' })).toBe(false);
  });
});

describe('WebBridge', () => {
  let bridge: WebBridge | null = null;
  afterEach(() => bridge?.stop());

  async function start(render: PageRenderer['render']) {
    const requests: RenderRequest[] = [];
    let closed = false;
    bridge = new WebBridge({ render: async (request) => { requests.push(request); return render(request); }, close: () => { closed = true; } });
    const env = await bridge.start();
    const base = env.HOWLNESS_WEB_BRIDGE!;
    const call = (body: unknown, init: { token?: string | null; method?: string; path?: string; headers?: Record<string, string> } = {}) => fetch(`${base}${init.path ?? '/render'}`, {
      method: init.method ?? 'POST',
      headers: { 'content-type': 'application/json', ...(init.token === null ? {} : { authorization: `Bearer ${init.token ?? env.HOWLNESS_WEB_BRIDGE_TOKEN}` }), ...init.headers },
      body: init.method === 'GET' ? undefined : JSON.stringify(body),
    });
    return { env, requests, call, wasClosed: () => closed };
  }

  it('hands the engine a loopback address and a token', async () => {
    const { env } = await start(async () => ({ url: '', status: 200, html: '', title: '' }));
    expect(env.HOWLNESS_WEB_BRIDGE).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(env.HOWLNESS_WEB_BRIDGE_TOKEN).toMatch(/^[0-9a-f]{48}$/);
  });

  it('renders a public page and answers with its html', async () => {
    const { call, requests } = await start(async (request) => ({ url: `${request.url}#done`, status: 200, html: '<p>hi</p>', title: 'T' }));
    const response = await call({ url: 'https://www.startpage.com/do/search?q=x', waitFor: 'a.result-title' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, url: 'https://www.startpage.com/do/search?q=x#done', status: 200, html: '<p>hi</p>', title: 'T' });
    expect(requests).toEqual([{ url: 'https://www.startpage.com/do/search?q=x', waitFor: 'a.result-title' }]);
  });

  it('refuses a missing or wrong token, a foreign Origin and other routes, without rendering anything', async () => {
    const { call, requests } = await start(async () => ({ url: '', status: 200, html: '', title: '' }));
    expect((await call({ url: 'https://example.com/' }, { token: null })).status).toBe(401);
    expect((await call({ url: 'https://example.com/' }, { token: 'wrong' })).status).toBe(401);
    expect((await call({ url: 'https://example.com/' }, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call({ url: 'https://example.com/' }, { path: '/other' })).status).toBe(404);
    expect((await call({ url: 'https://example.com/' }, { method: 'GET' })).status).toBe(404);
    expect(requests).toEqual([]);
  });

  it('refuses private targets and bad bodies before the window is touched', async () => {
    const { call, requests } = await start(async () => ({ url: '', status: 200, html: '', title: '' }));
    const refused = await call({ url: 'http://127.0.0.1:8787/api/state' });
    expect(refused.status).toBe(400);
    expect((await refused.json() as { error: string }).error).toMatch(/public hosts/);
    expect((await call({ nothing: true })).status).toBe(400);
    expect((await call('x'.repeat(10_000))).status).toBe(413);
    expect(requests).toEqual([]);
  });

  it('reports a window failure as an error the engine can show', async () => {
    const { call } = await start(async () => { throw new Error('www.startpage.com did not load in 20 s'); });
    const response = await call({ url: 'https://www.startpage.com/' });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ ok: false, error: 'www.startpage.com did not load in 20 s' });
  });

  it('closes the window when it stops', async () => {
    const { wasClosed } = await start(async () => ({ url: '', status: 200, html: '', title: '' }));
    bridge!.stop();
    expect(wasClosed()).toBe(true);
  });
});
