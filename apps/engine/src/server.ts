import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { EventHub } from './ws.js';

export type Handler = (ctx: RequestContext) => Promise<unknown> | unknown;

export interface RequestContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  body: unknown;
  raw: Buffer;
}

interface Route {
  method: string;
  parts: string[];
  handler: Handler;
  raw?: boolean;
  /** Checks its own credentials (a signed URL, a per-session token) instead of the app token. */
  open?: boolean;
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_JSON = 2 * 1024 * 1024;
const MAX_RAW = 40 * 1024 * 1024;

/**
 * Minimal router + auth + JSON/binary body handling. Loopback only; every
 * request needs the per-launch bearer token.
 */
export class ApiServer {
  #routes: Route[] = [];
  #server: http.Server;
  #wss: WebSocketServer;
  #token: string | null;
  #allowedOrigins: Set<string>;
  /** Other WebSocket endpoints by path prefix (`/terminals/` → the rest of the path), all behind the app token. */
  #sockets = new Map<string, (rest: string, ws: WebSocket) => void>();
  hub: EventHub;
  port = 0;

  constructor(token: string | null, hub: EventHub, allowedOrigins: string[] = [],
    options: { events?: boolean } = {}) {
    this.#token = token;
    this.hub = hub;
    this.#allowedOrigins = new Set(allowedOrigins);
    this.#server = http.createServer((req, res) => void this.#handle(req, res));
    this.#wss = new WebSocketServer({ noServer: true });
    this.#server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const extra = [...this.#sockets].find(([prefix]) => url.pathname.startsWith(prefix) && url.pathname.length > prefix.length);
      if (((url.pathname !== '/events' || options.events === false) && !extra) || !this.#authorized(req, url)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      if (extra) {
        const [prefix, handler] = extra;
        this.#wss.handleUpgrade(req, socket, head, (ws) => handler(decodeURIComponent(url.pathname.slice(prefix.length)), ws));
        return;
      }
      this.#wss.handleUpgrade(req, socket, head, (ws) => {
        this.hub.attach(ws);
        const after = Number(url.searchParams.get('after') ?? 0);
        if (Number.isFinite(after) && after > 0) {
          for (const event of this.hub.since(after)) ws.send(JSON.stringify(event));
        }
      });
    });
  }

  /** A WebSocket endpoint under `prefix` (ending in `/`); the handler gets the rest of the path. */
  socket(prefix: string, handler: (rest: string, ws: WebSocket) => void): this {
    this.#sockets.set(prefix, handler);
    return this;
  }

  get(path: string, handler: Handler): this {
    return this.#add('GET', path, handler);
  }

  post(path: string, handler: Handler): this {
    return this.#add('POST', path, handler);
  }

  put(path: string, handler: Handler): this {
    return this.#add('PUT', path, handler);
  }

  delete(path: string, handler: Handler): this {
    return this.#add('DELETE', path, handler);
  }

  /**
   * A route that does not need the app token because the handler checks its own credentials: a preview URL signed
   * for one artifact version, or a session's own MCP token. Anything it serves must be safe to the bearer of those.
   */
  open(method: 'GET' | 'POST' | 'DELETE', path: string, handler: Handler): this {
    this.#routes.push({ method, parts: path.split('/').filter(Boolean), handler, open: true });
    return this;
  }

  #add(method: string, path: string, handler: Handler, raw = false): this {
    this.#routes.push({ method, parts: path.split('/').filter(Boolean), handler, raw });
    return this;
  }

  async listen(port = 0, host = '127.0.0.1'): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once('error', reject);
      this.#server.listen(port, host, () => resolve());
    });
    const address = this.#server.address();
    this.port = typeof address === 'object' && address ? address.port : port;
    return this.port;
  }

  async close(): Promise<void> {
    this.#wss.close();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  #authorized(req: IncomingMessage, url: URL): boolean {
    const header = String(req.headers.authorization ?? '');
    const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
    const query = url.searchParams.get('token') ?? '';
    return this.#token === null || bearer === this.#token || query === this.#token;
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const origin = String(req.headers.origin ?? '');
    const isAllowedOrigin = this.#allowedOrigins.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    if (this.#token === null && origin) {
      this.#send(res, 403, { error: 'Browser origins are not accepted by this server.' });
      return;
    }
    if (origin && isAllowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type, x-filename');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(isAllowedOrigin ? 204 : 403).end();
      return;
    }
    const method = req.method ?? 'GET';
    const parts = url.pathname.split('/').filter(Boolean);
    let match: { route: Route; params: Record<string, string> } | null = null;
    for (const route of this.#routes) {
      if (route.method !== method) continue;
      let params: Record<string, string> | null;
      try {
        params = matchParts(route.parts, parts);
      } catch {
        this.#send(res, 400, { error: "invalid URL path" });
        return;
      }
      if (params) {
        match = { route, params };
        break;
      }
    }
    if (!match?.route.open && !this.#authorized(req, url)) {
      this.#send(res, 401, { error: 'unauthorized' });
      return;
    }
    if (!match) {
      this.#send(res, 404, { error: 'not found' });
      return;
    }
    try {
      const raw = await readBody(req, method === 'POST' || method === 'PUT' ? MAX_RAW : MAX_JSON);
      let body: unknown = null;
      if (raw.length) {
        const type = String(req.headers['content-type'] ?? '');
        if (type.includes('application/json')) {
          try {
            body = JSON.parse(raw.toString('utf8'));
          } catch {
            throw new HttpError(400, 'invalid JSON body');
          }
        }
      }
      const result = await match.route.handler({
        req,
        res,
        url,
        params: match.params,
        body,
        raw,
      });
      if (result === undefined || res.writableEnded) return;
      this.#send(res, 200, result);
    } catch (error) {
      // Handlers use both HttpError and `fail()`-style errors that carry a status.
      const carried = (error as { status?: unknown } | null)?.status;
      const status = error instanceof HttpError
        ? error.status
        : typeof carried === 'number' && Number.isInteger(carried) && carried >= 400 && carried <= 599
          ? carried
          : 500;
      const message = error instanceof Error ? error.message : String(error);
      if (status >= 500) console.error('[http]', method, url.pathname, error);
      const body: { error: string; code?: string; details?: unknown } = { error: message };
      // A handler can name why it refused, so the page can offer the right next step (ADR-0065: criteria-missing).
      const code = (error as { code?: unknown } | null)?.code;
      if (status < 500 && typeof code === 'string' && /^[a-z][a-z-]*$/.test(code)) {
        body.code = code;
        const details = (error as { details?: unknown }).details;
        if (details !== undefined) body.details = details;
      }
      this.#send(res, status, body);
    }
  }

  #send(res: ServerResponse, status: number, data: unknown): void {
    if (res.writableEnded) return;
    const body = JSON.stringify(data);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
    res.end(body);
  }
}

function matchParts(routeParts: string[], urlParts: string[]): Record<string, string> | null {
  if (routeParts.length !== urlParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < routeParts.length; i += 1) {
    const route = routeParts[i]!;
    const value = urlParts[i]!;
    if (route.startsWith(':')) params[route.slice(1)] = decodeURIComponent(value);
    else if (route !== value) return null;
  }
  return params;
}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function jsonBody<T>(body: unknown): T {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'expected a JSON object');
  return body as T;
}
