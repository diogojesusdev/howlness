import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BrowserFrontend } from './browser.js';

const info = { port: 4321, token: 'test-token', dataDir: '', version: '', node: '' };
let frontend: BrowserFrontend | undefined;
let directory: string | undefined;

afterEach(async () => {
  frontend?.close();
  frontend = undefined;
  if (directory) {
    await fs.unlink(path.join(directory, 'index.html'));
    await fs.rmdir(directory);
    directory = undefined;
  }
});

describe('local browser frontend', () => {
  it('serves the interface on loopback and puts engine credentials in the fragment', async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'howlness-browser-'));
    await fs.writeFile(path.join(directory, 'index.html'), '<html>howlness</html>');
    frontend = new BrowserFrontend(directory, null);
    const url = new URL(await frontend.url(info));
    expect(url.hostname).toBe('127.0.0.1');
    expect(JSON.parse(new URLSearchParams(url.hash.slice(1)).get('howlness-engine')!)).toEqual({
      port: 4321, token: 'test-token', controlPort: Number(url.port),
    });
    const response = await fetch(url);
    expect(await response.text()).toBe('<html>howlness</html>');
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect((await fetch(new URL('/missing.js', url))).status).toBe(404);
    expect((await fetch(url, { method: 'POST' })).status).toBe(405);
  });

  it('refuses to send engine credentials to a remote development URL', async () => {
    frontend = new BrowserFrontend('', 'https://example.com');
    await expect(frontend.url(info)).rejects.toThrow('localhost');
  });

  it('only accepts authenticated interface changes from the app origin', async () => {
    let view: 'desktop' | 'browser' = 'desktop';
    frontend = new BrowserFrontend('', 'http://localhost:1461', {
      token: () => info.token,
      get: () => view,
      set: async (next) => { view = next; },
    });
    const port = await frontend.controlPort();
    const endpoint = `http://127.0.0.1:${port}/howlness/view`;
    const headers = { origin: 'http://localhost:1461', authorization: 'Bearer test-token', 'content-type': 'application/json' };
    const request = (origin: string, token: string) => fetch(endpoint, {
      method: 'PUT',
      headers: { ...headers, origin, authorization: token },
      body: JSON.stringify({ view: 'browser', source: 'desktop' }),
    });
    expect((await request('http://evil.example', 'Bearer test-token')).status).toBe(403);
    expect((await request(headers.origin, 'Bearer wrong')).status).toBe(401);
    expect(view).toBe('desktop');
    expect((await request(headers.origin, headers.authorization)).status).toBe(200);
    expect(view).toBe('browser');
    const saved = await fetch(endpoint, { headers });
    expect(await saved.json()).toEqual({ view: 'browser' });
    const sameOrigin = await fetch(endpoint, { headers: { authorization: headers.authorization, 'sec-fetch-site': 'same-origin' } });
    expect(await sameOrigin.json()).toEqual({ view: 'browser' });
    expect((await fetch(endpoint, { headers: { authorization: headers.authorization } })).status).toBe(403);
  });
});
