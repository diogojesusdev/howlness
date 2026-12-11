import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { APP_CSP, type EngineInfo } from './logic.js';
import type { ViewPreference } from './view-preference.js';

export interface ViewControl {
  token: () => string | null;
  get: () => ViewPreference;
  set: (view: ViewPreference, source: ViewPreference) => Promise<void>;
}

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/** Serves the packaged interface on loopback; the engine remains a separate service. */
export class BrowserFrontend {
  #server: http.Server | null = null;
  #starting: Promise<string> | null = null;

  constructor(
    private readonly distDir: string,
    private readonly devUrl: string | null,
    private readonly control?: ViewControl,
  ) {}

  async url(info: EngineInfo): Promise<string> {
    const devBase = this.devUrl ? this.#localDevUrl() : null;
    const controlPort = await this.controlPort();
    const base = devBase ?? `http://127.0.0.1:${controlPort}/`;
    const url = new URL(base);
    url.hash = new URLSearchParams({ 'howlness-engine': JSON.stringify({ port: info.port, token: info.token, controlPort }) }).toString();
    return url.toString();
  }

  async controlPort(): Promise<number> {
    return Number(new URL(await this.#start()).port);
  }

  close(): void {
    this.#server?.close();
    this.#server = null;
    this.#starting = null;
  }

  #localDevUrl(): string {
    const url = new URL(this.devUrl!);
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error('the browser interface must be served from localhost');
    }
    return url.toString();
  }

  async #start(): Promise<string> {
    if (this.#starting) return this.#starting;
    if (this.devUrl) this.#localDevUrl();
    if (!this.devUrl) await fs.access(path.join(this.distDir, 'index.html'));
    if (this.#starting) return this.#starting;
    const server = http.createServer((request, response) => {
      void this.#serve(request, response);
    });
    this.#server = server;
    const starting = new Promise<string>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          reject(new Error('the browser interface could not start'));
          return;
        }
        resolve(`http://127.0.0.1:${address.port}/`);
      });
    }).catch((error: unknown) => {
      this.#server = null;
      this.#starting = null;
      throw error;
    });
    this.#starting = starting;
    return starting;
  }

  async #serve(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    response.setHeader('Content-Security-Policy', `${APP_CSP}; frame-ancestors 'none'`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    let requestUrl: URL;
    try {
      requestUrl = new URL(request.url ?? '/', 'http://localhost');
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (requestUrl.pathname === '/howlness/view' && this.control) {
      await this.#viewRequest(request, response);
      return;
    }
    if (requestUrl.pathname === '/howlness/switched-to-desktop' && request.method === 'GET') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.setHeader('Cache-Control', 'no-store');
      response.writeHead(200).end('<!doctype html><title>Howlness</title><link rel="icon" href="data:,"><p>Howlness is now open in the desktop app. You can close this tab.</p>');
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405).end();
      return;
    }
    let file: string;
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      file = path.resolve(this.distDir, `.${pathname === '/' ? '/index.html' : pathname}`);
      if (!file.startsWith(path.resolve(this.distDir) + path.sep)) {
        response.writeHead(403).end();
        return;
      }
    } catch {
      response.writeHead(400).end();
      return;
    }
    try {
      const content = await fs.readFile(file);
      response.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
      response.setHeader('Cache-Control', 'no-store');
      response.writeHead(200).end(request.method === 'HEAD' ? undefined : content);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      response.writeHead(code === 'ENOENT' || code === 'EISDIR' ? 404 : 500).end();
    }
  }

  async #viewRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const origin = request.headers.origin ?? '';
    const address = this.#server?.address();
    const localOrigin = address && typeof address !== 'string' ? `http://127.0.0.1:${address.port}` : '';
    const devOrigin = this.devUrl ? new URL(this.#localDevUrl()).origin : '';
    const sameOrigin = !origin && !!localOrigin && request.headers.host === localOrigin.slice('http://'.length)
      && request.headers['sec-fetch-site'] === 'same-origin';
    if (!sameOrigin && (!origin || ![localOrigin, devOrigin, 'app://howlness'].includes(origin))) {
      response.writeHead(403).end();
      return;
    }
    if (origin) response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
    response.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
    response.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS');
    response.setHeader('Cache-Control', 'no-store');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    const token = this.control?.token();
    if (!token || request.headers.authorization !== `Bearer ${token}`) {
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.writeHead(401).end(JSON.stringify({ error: 'The desktop connection has expired. Open the browser from howlness again.' }));
      return;
    }
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (request.method === 'GET') {
      response.writeHead(200).end(JSON.stringify({ view: this.control!.get() }));
      return;
    }
    if (request.method !== 'PUT') {
      response.writeHead(405).end();
      return;
    }
    try {
      let body = '';
      for await (const chunk of request) {
        body += String(chunk);
        if (body.length > 1024) {
          response.writeHead(413).end();
          return;
        }
      }
      const value: unknown = JSON.parse(body);
      if (!value || typeof value !== 'object' || !('view' in value) || (value.view !== 'desktop' && value.view !== 'browser')
        || !('source' in value) || (value.source !== 'desktop' && value.source !== 'browser')) {
        response.writeHead(400).end(JSON.stringify({ error: 'Invalid interface' }));
        return;
      }
      await this.control!.set(value.view, value.source);
      response.writeHead(200).end(JSON.stringify({ view: value.view }));
    } catch (error) {
      response.writeHead(500).end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  }
}
