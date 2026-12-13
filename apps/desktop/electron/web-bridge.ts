import crypto from 'node:crypto';
import http from 'node:http';

/**
 * The shell's side of the engine's hidden browser (`apps/engine/src/web-render.ts` is the other side): a loopback HTTP
 * server that renders one page at a time in a window nobody sees and answers with the HTML. The engine is a child
 * process and has no other channel to the shell, so the address and a random token travel in its environment. Nothing
 * here imports `electron`; the window itself is `web-renderer.ts`.
 */

export interface RenderRequest {
  url: string;
  /** CSS selector that appears once the page has drawn its content. */
  waitFor?: string;
}

export interface RenderResult {
  url: string;
  status: number;
  html: string;
  title: string;
}

export interface PageRenderer {
  render(request: RenderRequest): Promise<RenderResult>;
  close(): void;
}

const MAX_REQUEST_BYTES = 8_192;
const MAX_HTML_CHARS = 3_000_000;

/** The hosts a page may not be rendered from: this machine and the local network. */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host.includes(':')) return host === '::1' || host === '::' || /^(fc|fd|fe[89ab])/.test(host) || host.startsWith('::ffff:');
  const parts = host.split('.').map(Number);
  if (parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
    const [a, b] = parts as [number, number, number, number];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  // A bare number or hex form of an IPv4 address (http://2130706433/) is not a name.
  return /^[0-9x.]+$/i.test(host);
}

/** Null when `url` may be rendered; otherwise the reason. Only public web pages: the engine's own API must stay out of reach. */
export function renderUrlProblem(value: unknown): string | null {
  if (typeof value !== 'string') return 'url is missing';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'url is not a valid link';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'only http and https pages can be rendered';
  if (url.username || url.password) return 'links with a user name or password are not rendered';
  if (isLocalHost(url.hostname)) return 'only public hosts can be rendered';
  return null;
}

const SKIPPED_RESOURCES = new Set(['image', 'media', 'font', 'ping', 'cspReport']);

/** A request the hidden window must not make: a non-web scheme, the local network, or something a text page does not need. */
export function shouldBlockRequest(details: { url: string; resourceType?: string }): boolean {
  if (details.resourceType && SKIPPED_RESOURCES.has(details.resourceType)) return true;
  try {
    const url = new URL(details.url);
    if (url.protocol === 'data:' || url.protocol === 'blob:' || url.protocol === 'about:') return false;
    if (url.protocol === 'devtools:' || url.protocol === 'chrome-extension:') return true;
    if (url.protocol !== 'https:' && url.protocol !== 'http:' && url.protocol !== 'wss:' && url.protocol !== 'ws:') return true;
    return isLocalHost(url.hostname);
  } catch {
    return true;
  }
}

const same = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

export class WebBridge {
  #server: http.Server | null = null;
  #token = crypto.randomBytes(24).toString('hex');
  #port = 0;

  constructor(private readonly renderer: PageRenderer) {}

  /** Starts listening on a random loopback port; resolves with the environment the engine needs. */
  async start(): Promise<Record<string, string>> {
    if (!this.#server) {
      const server = http.createServer((req, res) => void this.#handle(req, res));
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve());
      });
      this.#port = (server.address() as { port: number }).port;
      this.#server = server;
    }
    return this.env();
  }

  env(): Record<string, string> {
    return { HOWLNESS_WEB_BRIDGE: `http://127.0.0.1:${this.#port}`, HOWLNESS_WEB_BRIDGE_TOKEN: this.#token };
  }

  stop(): void {
    this.#server?.close();
    this.#server = null;
    this.renderer.close();
  }

  async #handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const reply = (status: number, body: Record<string, unknown>) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    // A web page in the user's browser can reach loopback too: it cannot send this header or a matching Host.
    if (req.headers.host !== `127.0.0.1:${this.#port}` || req.headers.origin) return reply(403, { ok: false, error: 'forbidden' });
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    if (!same(given, this.#token)) return reply(401, { ok: false, error: 'unauthorized' });
    if (req.method !== 'POST' || req.url !== '/render') return reply(404, { ok: false, error: 'not found' });

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_REQUEST_BYTES) return reply(413, { ok: false, error: 'request too large' });
      chunks.push(chunk as Buffer);
    }
    let body: { url?: unknown; waitFor?: unknown };
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
    } catch {
      return reply(400, { ok: false, error: 'bad json' });
    }
    const problem = renderUrlProblem(body.url);
    if (problem) return reply(400, { ok: false, error: problem });
    const waitFor = typeof body.waitFor === 'string' && body.waitFor.length <= 200 ? body.waitFor : undefined;
    try {
      const page = await this.renderer.render({ url: body.url as string, waitFor });
      reply(200, { ok: true, ...page, html: page.html.slice(0, MAX_HTML_CHARS) });
    } catch (error) {
      reply(502, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
