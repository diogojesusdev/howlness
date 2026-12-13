import { BrowserWindow, session, type Session, type WebContents } from 'electron';
import { shouldBlockRequest, type PageRenderer, type RenderRequest, type RenderResult } from './web-bridge.js';

/**
 * The hidden window behind the engine's web_search. It never shows, never shares the user's profile (an in-memory
 * session of its own: no cookies, logins or history from the app or from any browser, all gone when the app exits),
 * runs sandboxed without Node, refuses downloads, permissions and pop-ups, and does not load images, media or fonts.
 * One page at a time; the window is created on demand and closed after a minute without work.
 */

export const WEB_PARTITION = 'howlness-web';
const LOAD_TIMEOUT_MS = 20_000;
const SETTLE_TIMEOUT_MS = 10_000;
const POLL_MS = 200;
const IDLE_CLOSE_MS = 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The session of the hidden window, so the shell's global navigation guard can leave its pages alone. */
export const webSession = (): Session => session.fromPartition(WEB_PARTITION);

export function isWebContents(contents: WebContents): boolean {
  return contents.session === webSession();
}

export class HiddenBrowser implements PageRenderer {
  #window: BrowserWindow | null = null;
  #chain: Promise<unknown> = Promise.resolve();
  #idle: NodeJS.Timeout | null = null;
  #status = 0;
  #configured = false;

  render(request: RenderRequest): Promise<RenderResult> {
    const run = this.#chain.then(() => this.#render(request));
    this.#chain = run.catch(() => undefined);
    return run;
  }

  close(): void {
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = null;
    const win = this.#window;
    this.#window = null;
    if (win && !win.isDestroyed()) win.destroy();
  }

  #configure(ses: Session): void {
    if (this.#configured) return;
    this.#configured = true;
    // A plain Chrome identity: Electron's own and the app's name in the user agent are what bot checks key on.
    ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|howlness)\/\S+/g, ''));
    ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: shouldBlockRequest(details) }));
    ses.webRequest.onCompleted((details) => {
      if (details.resourceType === 'mainFrame') this.#status = details.statusCode;
    });
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', (event) => event.preventDefault());
  }

  #open(): BrowserWindow {
    if (this.#window && !this.#window.isDestroyed()) return this.#window;
    const ses = webSession();
    this.#configure(ses);
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 900,
      skipTaskbar: true,
      webPreferences: {
        partition: WEB_PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        images: false,
        webgl: false,
        spellcheck: false,
        backgroundThrottling: false,
        enableWebSQL: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.setAudioMuted(true);
    win.on('closed', () => {
      if (this.#window === win) this.#window = null;
    });
    this.#window = win;
    return win;
  }

  async #render(request: RenderRequest): Promise<RenderResult> {
    if (this.#idle) clearTimeout(this.#idle);
    const win = this.#open();
    const contents = win.webContents;
    this.#status = 0;
    try {
      await this.#load(contents, request.url);
      await this.#settle(contents, request.waitFor);
      const html = String(await contents.executeJavaScript('document.documentElement.outerHTML'));
      return { url: contents.getURL() || request.url, status: this.#status || 200, html, title: contents.getTitle() };
    } finally {
      // Leave nothing running in the background and nothing rendered in memory between searches.
      if (!win.isDestroyed()) contents.stop();
      this.#idle = setTimeout(() => this.close(), IDLE_CLOSE_MS);
      this.#idle.unref?.();
    }
  }

  async #load(contents: WebContents, url: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${new URL(url).host} did not load in ${LOAD_TIMEOUT_MS / 1000} s`)), LOAD_TIMEOUT_MS);
    });
    try {
      await Promise.race([contents.loadURL(url).catch((error: Error & { errno?: number }) => {
        // ERR_ABORTED (-3) is a redirect or a challenge page replacing the navigation; the page that follows is what we want.
        if (error.errno === -3) return;
        throw error;
      }), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Waits for the page to show what was asked for; a challenge page that redirects after its proof of work gets the time to. */
  async #settle(contents: WebContents, selector: string | undefined): Promise<void> {
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    const probe = selector
      ? `document.readyState !== 'loading' && !!document.querySelector(${JSON.stringify(selector)})`
      : "document.readyState === 'complete'";
    while (Date.now() < deadline) {
      try {
        if (await contents.executeJavaScript(probe)) return;
      } catch {
        // The page is navigating (a challenge redirect): try again once it has settled.
      }
      await sleep(POLL_MS);
    }
  }
}
