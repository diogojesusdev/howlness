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
    expect(JSON.parse(new URLSearchParams(url.hash.slice(1)).get('howlness-engine')!)).toEqual({ port: 4321, token: 'test-token' });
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
});
