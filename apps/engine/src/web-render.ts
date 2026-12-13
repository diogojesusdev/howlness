import { WebError } from './web-core.js';

/**
 * A page as a real browser draws it. Search engines answer a script's request with a rate limit or a proof-of-work check,
 * but not a browser that runs their JavaScript. Under the desktop shell, the shell owns a hidden window in a throwaway
 * profile (nothing of the user's own browser or cookies) and offers it to the engine over a loopback HTTP bridge: the shell
 * puts the bridge's address and token in the engine's environment, `configureWebBridge` takes them out of it. Without the
 * shell (the plain dev server) there is no bridge and `available()` is false, so callers fall back to plain HTTP.
 */

export interface RenderedPage {
  /** Where the window ended up after redirects. */
  url: string;
  status: number;
  html: string;
  title: string;
}

export interface RenderOptions {
  /** CSS selector that appears once the page has drawn what is wanted; the window answers when it shows, or after a timeout. */
  waitFor?: string;
  signal?: AbortSignal;
}

export interface PageRenderer {
  available(): boolean;
  render(url: string, options?: RenderOptions): Promise<RenderedPage>;
}

export const BRIDGE_URL_ENV = 'HOWLNESS_WEB_BRIDGE';
export const BRIDGE_TOKEN_ENV = 'HOWLNESS_WEB_BRIDGE_TOKEN';
const BRIDGE_TIMEOUT_MS = 45_000;

export class BridgeRenderer implements PageRenderer {
  #base: string | null = null;
  #token = '';

  /** Reads the bridge's address and token from `env` and removes them: shells an agent starts must not inherit the token. */
  configure(env: NodeJS.ProcessEnv): void {
    const base = env[BRIDGE_URL_ENV]?.trim();
    const token = env[BRIDGE_TOKEN_ENV]?.trim();
    delete env[BRIDGE_URL_ENV];
    delete env[BRIDGE_TOKEN_ENV];
    this.#base = base && token && /^http:\/\/127\.0\.0\.1:\d+$/.test(base) ? base : null;
    this.#token = this.#base ? token! : '';
  }

  available(): boolean {
    return this.#base !== null;
  }

  async render(url: string, options: RenderOptions = {}): Promise<RenderedPage> {
    if (!this.#base) throw new WebError('There is no browser window to render pages in (the engine is not running under the desktop app).');
    const timeout = AbortSignal.timeout(BRIDGE_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${this.#base}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.#token}` },
        body: JSON.stringify({ url, waitFor: options.waitFor }),
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new WebError(`The hidden browser did not answer (${(error as Error).name === 'TimeoutError' ? 'timed out' : (error as Error).message}).`);
    }
    const body = await response.json().catch(() => null) as { ok?: boolean; error?: string; url?: string; status?: number; html?: string; title?: string } | null;
    if (!response.ok || !body?.ok) throw new WebError(`The hidden browser could not load the page: ${body?.error ?? `HTTP ${response.status}`}.`);
    return { url: body.url ?? url, status: body.status ?? 200, html: body.html ?? '', title: body.title ?? '' };
  }
}

export const webBridge = new BridgeRenderer();

/** Called once at engine start, before anything can start a child process. */
export function configureWebBridge(env: NodeJS.ProcessEnv = process.env): void {
  webBridge.configure(env);
}
