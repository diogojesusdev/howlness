/// <reference lib="dom" />
import type { Browser, BrowserContext, Locator, Page } from 'playwright-core';
import type { RawSnapshot, UiActResult, UiLogEntry, UiPageInfo, SnapshotOptions } from './types.js';
import { snapshotExpression } from './snapshot.js';

/**
 * The browser the agents use to test their own apps.
 *
 * One Chromium process for the engine, one isolated context per session (so two
 * agents never fight over the same tab), and a small ring buffer of console,
 * page-error and failed-request entries per page — that buffer is usually what
 * finds the "simple bug" faster than any screenshot.
 *
 * The binary is whatever Chrome/Edge is installed (no 150 MB download, and it
 * works in the packaged app). `HOWLNESS_BROWSER_PATH` and
 * `HOWLNESS_BROWSER_CHANNEL` override the detection.
 */

interface LaunchOptionsLike {
  headless?: boolean;
  channel?: 'chrome' | 'msedge' | 'chromium';
  executablePath?: string;
  args?: string[];
  timeout?: number;
}

interface ChromiumLike {
  launch(options?: LaunchOptionsLike): Promise<Browser>;
  connectOverCDP(endpointURL: string, options?: { timeout?: number }): Promise<Browser>;
}

interface SessionState {
  sessionId: string;
  scopeId: string;
  context: BrowserContext;
  page: Page;
  logs: UiLogEntry[];
  /** How many log entries the agent has already seen. */
  logCursor: number;
  lastUsed: number;
  /** Connected to a browser the user started: never close what is not ours. */
  attached?: boolean;
  connection?: Browser;
}

export interface OpenOptions {
  headed?: boolean;
  width?: number;
  height?: number;
  /** Wait for this selector before returning (optional). */
  waitForSelector?: string;
}

export interface ActInput {
  action: 'click' | 'fill' | 'type' | 'press' | 'select' | 'check' | 'uncheck' | 'hover' | 'focus' | 'scroll_into_view' | 'goto' | 'back' | 'forward' | 'reload' | 'wait';
  ref?: string;
  text?: string;
  key?: string;
  url?: string;
  timeoutMs?: number;
  force?: boolean;
  /** Press Enter after fill/type. */
  submit?: boolean;
}

export interface AssertInput {
  text?: string;
  ref?: string;
  role?: string;
  name?: string;
  url?: string;
  absent?: boolean;
  timeoutMs?: number;
}

export interface AssertResult {
  passed: boolean;
  message: string;
  observed: string;
}

const VIEWPORT = { width: 1280, height: 800 };
const ACTION_TIMEOUT_MS = 7_000;
const NAV_TIMEOUT_MS = 20_000;
const IDLE_CLOSE_MS = Number(process.env.HOWLNESS_UI_IDLE_MS ?? 10 * 60_000);
const MAX_LOGS = 300;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const firstLine = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error);
  return text.split('\n').map((line) => line.trim()).find(Boolean) ?? text;
};

export class BrowserHost {
  #browser: Browser | null = null;
  #label = '';
  #headed = false;
  #sessions = new Map<string, SessionState>();
  #launching: Promise<Browser> | null = null;
  #idleTimer: ReturnType<typeof setTimeout> | null = null;
  #failure: string | null = null;

  /** Which browser was picked, for the tool result and for diagnostics. */
  get label(): string {
    return this.#label || 'Chromium';
  }

  get headed(): boolean {
    return this.#headed;
  }

  has(sessionId: string): boolean {
    const state = this.#sessions.get(sessionId);
    if (!state || state.page.isClosed()) return false;
    if (state.attached) return true;
    return this.#browser?.isConnected() === true;
  }

  /** True when this session drives a browser somebody else started (CDP). */
  isAttached(sessionId: string): boolean {
    return this.#sessions.get(sessionId)?.attached === true;
  }

  /** Open (or reuse) the session's page and navigate it to `url`. */
  async open(sessionId: string, scopeId: string, url: string, options: OpenOptions = {}): Promise<{ page: Page; info: UiPageInfo; navigated: boolean }> {
    const width = clamp(options.width ?? VIEWPORT.width, 320, 3840);
    const height = clamp(options.height ?? VIEWPORT.height, 240, 2160);
    let state = this.#sessions.get(sessionId);
    // A dead page, or a launched browser that went away, is replaced. An attached
    // browser is not ours to judge: keep it until the page itself closes.
    if (state && (state.page.isClosed() || (!state.attached && this.#browser?.isConnected() !== true))) {
      await this.closeSession(sessionId);
      state = undefined;
    }

    if (!state) {
      const browser = await this.#browserFor(!!options.headed);
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 1,
        ignoreHTTPSErrors: true,
        locale: 'en-US',
        timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone,
        permissions: [],
      });
      const page = await context.newPage();
      page.setDefaultTimeout(ACTION_TIMEOUT_MS);
      page.setDefaultNavigationTimeout(NAV_TIMEOUT_MS);
      state = { sessionId, scopeId, context, page, logs: [], logCursor: 0, lastUsed: Date.now() };
      this.#sessions.set(sessionId, state);
      this.#captureLogs(state);
    } else if (state.page.viewportSize()?.width !== width || state.page.viewportSize()?.height !== height) {
      await state.page.setViewportSize({ width, height }).catch(() => undefined);
    }

    const before = state.page.url();
    const sameUrl = before === url || (before !== 'about:blank' && stripHash(before) === stripHash(url));
    if (!sameUrl) {
      await state.page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
    } else {
      await state.page.waitForLoadState('domcontentloaded', { timeout: 5_000 }).catch(() => undefined);
    }
    if (options.waitForSelector) {
      await state.page.locator(options.waitForSelector).first().waitFor({ state: 'visible', timeout: ACTION_TIMEOUT_MS }).catch(() => undefined);
    }
    await this.#settle(state.page);
    state.lastUsed = Date.now();
    this.#touch();
    const info = await this.#info(state.page);
    return { page: state.page, info, navigated: before !== info.url };
  }

  page(sessionId: string): Page {
    const state = this.#sessions.get(sessionId);
    if (!state) throw new Error('No page is open in this session. Call ui_open first.');
    if (state.page.isClosed()) throw new Error('The page was closed. Call ui_open again.');
    state.lastUsed = Date.now();
    return state.page;
  }

  /**
   * Attach to a browser that is already running (Chrome/Edge over CDP, or a Tauri
   * window started with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=…`).
   * Reuses the first real page, so the agent drives what the user is looking at.
   */
  async attach(sessionId: string, scopeId: string, endpoint: string): Promise<{ info: UiPageInfo; reusedPage: boolean }> {
    const chromium = await this.#chromium();
    await this.closeSession(sessionId);
    let connection: Browser;
    try {
      connection = await chromium.connectOverCDP(endpoint, { timeout: 15_000 });
    } catch (error) {
      throw new Error(
        `Could not attach to the browser at ${endpoint}: ${firstLine(error)}\n`
        + 'Start it with remote debugging enabled (Chrome: --remote-debugging-port=9222; '
        + 'Tauri/WebView2: WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333), then try again.',
      );
    }
    const context = connection.contexts()[0];
    if (!context) {
      await connection.close().catch(() => undefined);
      throw new Error(`The browser at ${endpoint} exposes no window to drive. Open the app in it first.`);
    }
    const pages = context.pages().filter((page) => !page.url().startsWith('devtools://'));
    const reusedPage = pages.length > 0;
    const page = pages[0] ?? await context.newPage();
    page.setDefaultTimeout(ACTION_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(NAV_TIMEOUT_MS);
    const state: SessionState = {
      sessionId,
      scopeId,
      context,
      page,
      logs: [],
      logCursor: 0,
      lastUsed: Date.now(),
      attached: true,
      connection,
    };
    this.#sessions.set(sessionId, state);
    this.#captureLogs(state);
    this.#touch();
    return { info: await this.#info(page), reusedPage };
  }

  async navigate(sessionId: string, url: string, options: { waitForSelector?: string } = {}): Promise<UiPageInfo> {
    const state = this.#requireState(sessionId);
    await state.page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
    if (options.waitForSelector) {
      await state.page.locator(options.waitForSelector).first().waitFor({ state: 'visible', timeout: ACTION_TIMEOUT_MS }).catch(() => undefined);
    }
    await this.#settle(state.page);
    return this.#info(state.page);
  }

  async info(sessionId: string): Promise<UiPageInfo> {
    return this.#info(this.page(sessionId));
  }

  async snapshot(sessionId: string, options: Partial<SnapshotOptions> = {}): Promise<RawSnapshot> {
    const page = this.page(sessionId);
    const raw = await page.evaluate(snapshotExpression({ full: options.full === true, maxNodes: options.maxNodes ?? 400 })) as unknown as RawSnapshot;
    // The evaluate result is structurally identical; normalize to be safe.
    return {
      url: page.url() || raw.url,
      title: raw.title || '',
      width: raw.width || 0,
      height: raw.height || 0,
      nodes: Array.isArray(raw.nodes) ? raw.nodes : [],
      skipped: raw.skipped ?? 0,
      truncated: raw.truncated === true,
    };
  }

  /** Perform one user action, then let the page settle. */
  async act(sessionId: string, input: ActInput): Promise<UiActResult> {
    const state = this.#requireState(sessionId);
    let page = state.page;
    const timeout = clamp(input.timeoutMs ?? ACTION_TIMEOUT_MS, 500, 60_000);
    const before = await this.#info(page);
    const target = input.ref ? this.#locator(page, input.ref) : null;
    let description = '';

    switch (input.action) {
      case 'click': {
        const locator = this.#need(target, 'click');
        // A link that opens a tab would otherwise leave the agent driving a dead page.
        const opensTab = (await locator.getAttribute('target').catch(() => null)) === '_blank';
        const popup = opensTab ? page.context().waitForEvent('page', { timeout: 5_000 }).catch(() => null) : null;
        await this.#click(locator, timeout, input.force === true);
        description = `Clicked ${await this.#describe(locator)}`;
        if (popup) {
          const opened = await popup;
          if (opened) {
            await opened.waitForLoadState('domcontentloaded', { timeout: NAV_TIMEOUT_MS }).catch(() => undefined);
            state.page = opened;
            this.#captureLogs(state);
            page = opened;
            description += ' (a new tab opened; now testing it)';
          }
        }
        break;
      }
      case 'fill': {
        const locator = this.#need(target, 'fill');
        const text = input.text ?? '';
        try {
          await locator.fill(text, { timeout });
        } catch {
          await locator.click({ timeout });
          await page.keyboard.insertText(text);
        }
        if (input.submit) await page.keyboard.press('Enter');
        description = `Filled ${await this.#describe(locator)} with "${text.slice(0, 80)}"`;
        break;
      }
      case 'type': {
        const locator = this.#need(target, 'type');
        await locator.click({ timeout });
        if (input.text) await page.keyboard.type(input.text, { delay: 12 });
        if (input.submit) await page.keyboard.press('Enter');
        description = `Typed "${(input.text ?? '').slice(0, 80)}" into ${await this.#describe(locator)}`;
        break;
      }
      case 'press': {
        const key = input.key ?? input.text ?? '';
        if (!key) throw new Error('ui_act action "press" needs a key, for example "Enter" or "Control+A".');
        if (target) await target.press(key, { timeout });
        else await page.keyboard.press(key);
        description = `Pressed ${key}${target ? ` on ${await this.#describe(target)}` : ''}`;
        break;
      }
      case 'select': {
        const locator = this.#need(target, 'select');
        const value = input.text ?? '';
        if (!value) throw new Error('ui_act action "select" needs the option text in `text`.');
        try {
          await locator.selectOption(value, { timeout });
        } catch {
          try {
            await locator.selectOption({ label: value }, { timeout });
          } catch {
            await locator.selectOption({ value }, { timeout });
          }
        }
        description = `Selected "${value}" in ${await this.#describe(locator)}`;
        break;
      }
      case 'check':
      case 'uncheck': {
        const locator = this.#need(target, input.action);
        await locator[input.action]({ timeout });
        description = `${input.action === 'check' ? 'Checked' : 'Unchecked'} ${await this.#describe(locator)}`;
        break;
      }
      case 'hover': {
        await this.#need(target, 'hover').hover({ timeout });
        description = `Hovered ${await this.#describe(target!)}`;
        break;
      }
      case 'focus': {
        await this.#need(target, 'focus').focus({ timeout });
        description = `Focused ${await this.#describe(target!)}`;
        break;
      }
      case 'scroll_into_view': {
        await this.#need(target, 'scroll_into_view').scrollIntoViewIfNeeded({ timeout });
        description = `Scrolled ${await this.#describe(target!)} into view`;
        break;
      }
      case 'goto': {
        const url = input.url ?? input.text;
        if (!url) throw new Error('ui_act action "goto" needs a url.');
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
        description = `Navigated to ${url}`;
        break;
      }
      case 'back': {
        await page.goBack({ waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
        description = 'Went back';
        break;
      }
      case 'forward': {
        await page.goForward({ waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
        description = 'Went forward';
        break;
      }
      case 'reload': {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
        description = 'Reloaded the page';
        break;
      }
      case 'wait': {
        if (input.ref || input.text) {
          await this.#waitFor(state, { ref: input.ref, text: input.text }, timeout, false);
          description = `Waited for ${input.ref ? input.ref : `text "${input.text}"`}`;
        } else {
          await sleep(clamp(timeout, 50, 30_000));
          description = `Waited ${timeout}ms`;
        }
        break;
      }
      default:
        throw new Error(`Unknown ui_act action "${String((input as { action?: string }).action)}".`);
    }

    await this.#settle(page);
    const after = await this.#info(page);
    return {
      ok: true,
      action: input.action,
      description,
      url: after.url,
      title: after.title,
      navigated: before.url !== after.url,
    };
  }

  /**
   * Wait until the conditions hold (or never do, when `absent`). One assertion
   * call, several checks — the agent gets a clear pass/fail and what it saw.
   */
  async assert(sessionId: string, input: AssertInput): Promise<AssertResult> {
    const state = this.#requireState(sessionId);
    const timeout = clamp(input.timeoutMs ?? 5_000, 200, 60_000);
    const checks = describeChecks(input);
    if (!checks.length) throw new Error('ui_assert needs at least one of: text, ref, role+name, url.');
    const deadline = Date.now() + timeout;
    let passed = false;
    let lastError = '';
    for (;;) {
      try {
        passed = await this.#check(state.page, input);
        lastError = '';
      } catch (error) {
        passed = false;
        lastError = firstLine(error);
      }
      if (passed !== (input.absent === true)) break;
      if (Date.now() >= deadline) break;
      await sleep(150);
    }
    const observed = await this.#observed(state);
    // With `absent`, a check that could not even run is a failure, not a pass.
    const verified = input.absent !== true ? passed : !passed && !lastError;
    const expectation = input.absent ? `absent: ${checks.join(', ')}` : checks.join(', ');
    const detail = lastError ? ` (${lastError})` : '';
    return {
      passed: verified,
      message: verified
        ? `PASS — ${expectation}`
        : `FAIL — expected ${expectation}${detail}\nObserved: ${observed}`,
      observed,
    };
  }

  async screenshot(sessionId: string, options: { ref?: string; fullPage?: boolean } = {}): Promise<{ bytes: Buffer; info: UiPageInfo }> {
    const page = this.page(sessionId);
    if (options.ref) {
      const locator = this.#locator(page, options.ref);
      const count = await locator.count();
      if (!count) throw new Error(`ui_screenshot: no element with ref ${options.ref}. Call ui_snapshot for current refs.`);
      const bytes = await locator.first().screenshot({ type: 'png', timeout: ACTION_TIMEOUT_MS });
      return { bytes, info: await this.#info(page) };
    }
    const bytes = await page.screenshot({ type: 'png', fullPage: options.fullPage === true, animations: 'disabled', scale: 'css' });
    return { bytes, info: await this.#info(page) };
  }

  /** Read console/network failures. Without `all`, only entries the agent has not seen. */
  logs(sessionId: string, options: { all?: boolean; clear?: boolean; limit?: number } = {}): UiLogEntry[] {
    const state = this.#requireState(sessionId);
    const limit = clamp(options.limit ?? 60, 1, MAX_LOGS);
    const from = options.all ? 0 : state.logCursor;
    const entries = state.logs.slice(from).slice(-limit);
    if (options.clear) {
      state.logs = [];
      state.logCursor = 0;
    } else {
      state.logCursor = state.logs.length;
    }
    return entries;
  }

  async evaluate(sessionId: string, expression: string): Promise<string> {
    const page = this.page(sessionId);
    const result = await page.evaluate(async (code: string) => {
      // eslint-disable-next-line no-new-func
      const fn = new Function(`return (async () => (${code}))();`);
      const value = await fn();
      try {
        return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
      } catch {
        return String(value);
      }
    }, expression);
    return typeof result === 'string' ? result : JSON.stringify(result);
  }

  async closeSession(sessionId: string): Promise<boolean> {
    const state = this.#sessions.get(sessionId);
    if (!state) return false;
    this.#sessions.delete(sessionId);
    if (state.attached) {
      // Only drop the connection: the window belongs to the user.
      await state.connection?.close().catch(() => undefined);
      return true;
    }
    await state.context.close().catch(() => undefined);
    if (!this.#sessions.size) this.#scheduleIdle();
    return true;
  }

  async closeAll(): Promise<void> {
    for (const sessionId of [...this.#sessions.keys()]) await this.closeSession(sessionId);
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
    await this.#browser?.close().catch(() => undefined);
    this.#browser = null;
  }

  // ---------- internals ----------

  async #browserFor(headed: boolean): Promise<Browser> {
    if (this.#browser?.isConnected()) {
      if (this.#headed !== headed) {
        // A running browser cannot switch mode; reuse it and say so via `headed`.
        return this.#browser;
      }
      return this.#browser;
    }
    if (this.#launching) return this.#launching;
    this.#launching = this.#launch(headed);
    try {
      const browser = await this.#launching;
      this.#browser = browser;
      this.#headed = headed;
      browser.on('disconnected', () => {
        this.#browser = null;
        this.#sessions.clear();
      });
      this.#touch();
      return browser;
    } finally {
      this.#launching = null;
    }
  }

  async #chromium(): Promise<ChromiumLike> {
    const loaded = await import('playwright-core').catch(() => null) as unknown as { chromium?: ChromiumLike } | null;
    if (!loaded?.chromium) {
      throw new Error(
        'Browser automation is not available in this build: the "playwright-core" package is missing. '
        + 'Reinstall the engine dependencies, or set HOWLNESS_BROWSER_PATH to a Chrome/Edge executable.',
      );
    }
    return loaded.chromium;
  }

  async #launch(headed: boolean): Promise<Browser> {
    const chromium = await this.#chromium();
    const configuredPath = process.env.HOWLNESS_BROWSER_PATH?.trim();
    const configuredChannel = process.env.HOWLNESS_BROWSER_CHANNEL?.trim() as LaunchOptionsLike['channel'] | undefined;
    const candidates: Array<{ label: string; options: LaunchOptionsLike }> = [];
    if (configuredPath) candidates.push({ label: `the browser at ${configuredPath}`, options: { executablePath: configuredPath } });
    if (configuredChannel) candidates.push({ label: configuredChannel, options: { channel: configuredChannel } });
    candidates.push({ label: 'Google Chrome', options: { channel: 'chrome' } });
    candidates.push({ label: 'Microsoft Edge', options: { channel: 'msedge' } });
    candidates.push({ label: 'bundled Chromium', options: {} });

    const failures: string[] = [];
    for (const candidate of candidates) {
      try {
        const browser = await chromium.launch({
          ...candidate.options,
          headless: !headed,
          args: ['--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling'],
          timeout: 30_000,
        });
        this.#label = `${candidate.label}${headed ? ' (visible)' : ' (headless)'}`;
        this.#failure = null;
        return browser;
      } catch (error) {
        failures.push(`${candidate.label}: ${firstLine(error)}`);
      }
    }
    this.#failure = failures.join('\n');
    throw new Error(
      'Could not start a browser for UI testing.\n'
      + `Tried:\n- ${failures.join('\n- ')}\n`
      + 'Install Google Chrome or Microsoft Edge, or set HOWLNESS_BROWSER_PATH to a Chromium-based browser executable.',
    );
  }

  #requireState(sessionId: string): SessionState {
    const state = this.#sessions.get(sessionId);
    if (!state) throw new Error('No page is open in this session. Call ui_open first.');
    if (state.page.isClosed()) throw new Error('The page was closed. Call ui_open again.');
    state.lastUsed = Date.now();
    this.#touch();
    return state;
  }

  #touch(): void {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    if (!Number.isFinite(IDLE_CLOSE_MS) || IDLE_CLOSE_MS <= 0) return;
    this.#idleTimer = setTimeout(() => void this.#reapIdle(), IDLE_CLOSE_MS);
    this.#idleTimer.unref?.();
  }

  #scheduleIdle(): void {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => void this.#reapIdle(), IDLE_CLOSE_MS);
    this.#idleTimer.unref?.();
  }

  async #reapIdle(): Promise<void> {
    const now = Date.now();
    for (const [sessionId, state] of [...this.#sessions]) {
      if (now - state.lastUsed >= IDLE_CLOSE_MS) await this.closeSession(sessionId);
    }
    if (!this.#sessions.size) {
      await this.#browser?.close().catch(() => undefined);
      this.#browser = null;
    }
  }

  #captureLogs(state: SessionState): void {
    const { page } = state;
    const push = (entry: UiLogEntry) => {
      state.logs.push(entry);
      if (state.logs.length > MAX_LOGS) {
        const excess = state.logs.length - MAX_LOGS;
        state.logs = state.logs.slice(excess);
        state.logCursor = Math.max(0, state.logCursor - excess);
      }
    };
    const at = () => new Date().toISOString();
    page.on('console', (message) => {
      const type = message.type();
      if (type !== 'error' && type !== 'warning' && type !== 'info' && type !== 'log' && type !== 'debug') return;
      const text = message.text().replace(/\s+/g, ' ').trim();
      if (!text) return;
      const location = message.location();
      const where = location?.url ? ` (${shortUrl(location.url)}:${location.lineNumber ?? 0})` : '';
      push({ kind: 'console', level: type as UiLogEntry['level'], text: `${text}${where}`, at: at() });
    });
    page.on('pageerror', (error) => {
      push({ kind: 'pageerror', level: 'error', text: firstLine(error), at: at() });
    });
    page.on('requestfailed', (request) => {
      const failure = request.failure();
      if (!failure) return;
      if (/favicon/i.test(request.url())) return;
      if (/net::ERR_ABORTED/.test(failure.errorText)) return;
      push({ kind: 'requestfailed', level: 'error', text: `${request.method()} ${shortUrl(request.url())} — ${failure.errorText}`, at: at() });
    });
    page.on('response', (response) => {
      const status = response.status();
      if (status < 400) return;
      if (/favicon/i.test(response.url())) return;
      push({ kind: 'http', level: 'error', text: `${status} ${response.request().method()} ${shortUrl(response.url())}`, at: at() });
    });
  }

  async #info(page: Page): Promise<UiPageInfo> {
    const viewport = page.viewportSize() ?? VIEWPORT;
    let title = '';
    try {
      title = await page.title();
    } catch {
      title = '';
    }
    return { url: page.url(), title, width: viewport.width, height: viewport.height };
  }

  /** Let pending renders/requests finish, without hanging the tool call. */
  async #settle(page: Page): Promise<void> {
    await page.waitForLoadState('networkidle', { timeout: 1_000 }).catch(() => undefined);
    await sleep(120);
  }

  #locator(page: Page, ref: string): Locator {
    const clean = ref.trim().replace(/^\[|\]$/g, '');
    if (!/^[A-Za-z0-9_-]+$/.test(clean)) throw new Error(`"${ref}" is not a valid element ref. Refs look like e12.`);
    return page.locator(`[data-hl-ref="${clean}"]`).first();
  }

  #need(locator: Locator | null, action: string): Locator {
    if (!locator) throw new Error(`ui_act action "${action}" needs a ref from ui_snapshot.`);
    return locator;
  }

  async #click(locator: Locator, timeout: number, force: boolean): Promise<void> {
    try {
      await locator.click({ timeout, force });
    } catch (error) {
      const message = firstLine(error);
      // A sticky header or an animation can swallow the first click; retry once after scrolling.
      if (!force && /intercepts pointer events|not stable|not visible|outside of the viewport/i.test(message)) {
        await locator.scrollIntoViewIfNeeded({ timeout }).catch(() => undefined);
        await sleep(150);
        try {
          await locator.click({ timeout: Math.min(timeout, 3_000), force: true });
          return;
        } catch {
          // fall through to the original, more informative error
        }
      }
      throw new Error(`${message}\nThe element exists but could not be clicked. Take ui_snapshot again (the page may have re-rendered), close the overlay that covers it, or pass force: true.`);
    }
  }

  async #describe(locator: Locator): Promise<string> {
    try {
      const ref = await locator.getAttribute('data-hl-ref');
      const role = await locator.evaluate((el) => (el.getAttribute('role') ?? el.tagName.toLowerCase()));
      const label = (await locator.evaluate((el) => (el.getAttribute('aria-label') ?? (el as HTMLElement).innerText ?? ''))).replace(/\s+/g, ' ').trim().slice(0, 80);
      return `${ref ? `[${ref}] ` : ''}${role}${label ? ` "${label}"` : ''}`;
    } catch {
      return 'the element';
    }
  }

  async #check(page: Page, input: AssertInput): Promise<boolean> {
    if (input.url) {
      const url = page.url();
      if (input.url.startsWith('/') && input.url.endsWith('/') && input.url.length > 2) {
        if (!new RegExp(input.url.slice(1, -1)).test(url)) return false;
      } else if (!url.includes(input.url)) {
        return false;
      }
    }
    if (input.ref) {
      const locator = this.#locator(page, input.ref);
      if ((await locator.count()) === 0) return false;
      if (!(await locator.first().isVisible())) return false;
    }
    if (input.text) {
      if (!await this.#visibleText(page, input.text)) return false;
    }
    if (input.role) {
      const byRole = page.getByRole(input.role as never, input.name ? { name: input.name } : {}) as Locator;
      if (!await this.#visibleLocator(byRole)) return false;
    } else if (input.name) {
      if (!await this.#visibleText(page, input.name)) return false;
    }
    return true;
  }

  async #visibleText(page: Page, text: string): Promise<boolean> {
    const matches = page.getByText(text, { exact: false });
    for (const match of await matches.all()) {
      if (await match.isVisible().catch(() => false)) return true;
    }
    return false;
  }

  async #visibleLocator(locator: Locator): Promise<boolean> {
    if ((await locator.count()) === 0) return false;
    return locator.first().isVisible().catch(() => false);
  }

  async #waitFor(state: SessionState, input: { ref?: string; text?: string }, timeout: number, absent: boolean): Promise<void> {
    const deadline = Date.now() + timeout;
    for (;;) {
      const ok = await this.#check(state.page, input).catch(() => false);
      if (ok !== absent) return;
      if (Date.now() >= deadline) throw new Error(`Timed out after ${timeout}ms waiting for ${input.ref ?? `text "${input.text}"`}.`);
      await sleep(120);
    }
  }

  async #observed(state: SessionState): Promise<string> {
    const page = state.page;
    const url = page.url();
    let text = '';
    try {
      text = (await page.evaluate(() => (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 600))) as string;
    } catch {
      text = '';
    }
    const logs = state.logs.filter((entry) => entry.level === 'error').slice(-3).map((entry) => entry.text);
    const parts = [`url ${url}`, text ? `visible text: ${text}` : 'no visible text'];
    if (logs.length) parts.push(`recent errors: ${logs.join(' | ')}`);
    return parts.join(' · ');
  }
}

function describeChecks(input: AssertInput): string[] {
  const checks: string[] = [];
  if (input.text) checks.push(`text "${input.text}" is on the page`);
  if (input.ref) checks.push(`${input.ref} is visible`);
  if (input.role) checks.push(`a ${input.role}${input.name ? ` named "${input.name}"` : ''} is visible`);
  else if (input.name) checks.push(`an element named "${input.name}" is visible`);
  if (input.url) checks.push(`the URL matches "${input.url}"`);
  return checks;
}

function shortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return url;
  }
}

function stripHash(url: string): string {
  const index = url.indexOf('#');
  return index < 0 ? url : url.slice(0, index);
}

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : min;
}
