import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { APP_CSP, type EngineInfo } from './logic.js';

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

  constructor(private readonly distDir: string, private readonly devUrl: string | null) {}

  async url(info: EngineInfo): Promise<string> {
    const base = this.devUrl ? this.#localDevUrl() : await this.#start();
    const url = new URL(base);
    url.hash = new URLSearchParams({ 'howlness-engine': JSON.stringify({ port: info.port, token: info.token }) }).toString();
    return url.toString();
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
    await fs.access(path.join(this.distDir, 'index.html'));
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
}
