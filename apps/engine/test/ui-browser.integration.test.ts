import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrowserHost } from '../src/ui/browser.js';
import { createUiTools } from '../src/pi/ui-tools.js';
import { runDirOf } from '../src/runs.js';
import { probeUniqueApp } from '../src/ui/target.js';
import { startFixtureApp, type FixtureApp } from './helpers/fixture-app.js';
import { detectBrowser } from './helpers/browser-availability.js';
import { startBrowserWithCdp } from './helpers/chrome-cdp.js';import { repoRoot } from './helpers/engine.js';
import { removeTempDir } from './helpers/tmp.js';

/**
 * Drives the real browser against a real page. These are the tests that would
 * have caught every "the agent could not verify its own UI" bug: refs, waiting,
 * console errors, assertions, screenshots and the run-report address.
 */

const dataDir = path.join(repoRoot, '.test-tmp', `ui-data-${process.pid}-${Date.now()}`);
process.env.HOWLNESS_DATA_DIR = dataDir;

const browserAvailable = await detectBrowser();

type ToolResult = { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean };

const textOf = (result: ToolResult): string => result.content.filter((block) => block.type === 'text').map((block) => block.text ?? '').join('\n');
const imageOf = (result: ToolResult) => result.content.find((block) => block.type === 'image');

function refFor(text: string, role: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`\\[([a-zA-Z0-9]+)\\] ${role} "${escaped}"`).exec(text);
  if (!match) throw new Error(`no ${role} "${name}" in snapshot:\n${text}`);
  return match[1]!;
}

describe.skipIf(!browserAvailable)('UI tools in a real browser', () => {
  let app: FixtureApp;
  let browser: BrowserHost;
  let tools: ReturnType<typeof createUiTools>;

  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return await tool.execute('call-1', args, undefined, undefined, undefined as never) as unknown as ToolResult;
  };

  beforeAll(async () => {
    app = await startFixtureApp();
    browser = new BrowserHost();
    fs.mkdirSync(dataDir, { recursive: true });
    tools = createUiTools({
      browser,
      sessionId: 'session-ui',
      scopeId: 'scope-ui',
      cwd: repoRoot,
      scopeLabel: 'fixture app',
    });
  }, 60_000);

  afterAll(async () => {
    await browser?.closeAll();
    await app?.close();
    removeTempDir(dataDir);
  });

  it('opens the app and returns a snapshot with usable refs', async () => {
    const result = await call('ui_open', { url: app.url });
    const text = textOf(result);
    expect(result.isError).toBeFalsy();
    expect(text).toContain('Page "Invoice book"');
    expect(text).toContain('button "Add invoice"');
    expect(text).toContain('textbox "Search invoices"');
    expect(text).toContain('checkbox "Paid only"');
    expect(refFor(text, 'button', 'Add invoice')).toMatch(/^e\d+$/);
  }, 60_000);

  it('clicks, sees the result, and asserts it', async () => {
    const snapshot = textOf(await call('ui_snapshot'));
    const add = refFor(snapshot, 'button', 'Add invoice');
    const after = await call('ui_act', { action: 'click', ref: add });
    const text = textOf(after);
    expect(text).toContain('Clicked');
    expect(text).toContain('Added invoice 3.');

    const pass = await call('ui_assert', { text: 'Added invoice 3.' });
    expect(pass.isError).toBeFalsy();
    expect(textOf(pass)).toContain('PASS');

    const fail = await call('ui_assert', { text: 'Nothing selected yet.' });
    expect(fail.isError).toBe(true);
    expect(textOf(fail)).toContain('FAIL');
    expect(textOf(fail)).toContain('Observed:');
    expect(imageOf(fail), 'a failure should come with a screenshot').toBeTruthy();
  }, 60_000);

  it('fills and submits a form, then waits for a delayed update', async () => {
    const snapshot = textOf(await call('ui_snapshot'));
    const search = refFor(snapshot, 'textbox', 'Search invoices');
    await call('ui_act', { action: 'fill', ref: search, text: 'acme', submit: true });
    const assert = await call('ui_assert', { text: '1 result for "acme".' });
    expect(assert.isError).toBeFalsy();

    const next = textOf(await call('ui_snapshot'));
    const late = refFor(next, 'button', 'Load late content');
    await call('ui_act', { action: 'click', ref: late });
    const lateAssert = await call('ui_assert', { text: 'Late content ready', timeout_ms: 4000 });
    expect(lateAssert.isError).toBeFalsy();
  }, 60_000);

  it('selects, checks, and reports state in the snapshot', async () => {
    const snapshot = textOf(await call('ui_snapshot'));
    const select = refFor(snapshot, 'combobox', 'Status');
    await call('ui_act', { action: 'select', ref: select, text: 'Paid' });
    expect(textOf(await call('ui_snapshot'))).toContain('Filter: paid');

    const box = refFor(textOf(await call('ui_snapshot')), 'checkbox', 'Paid only');
    await call('ui_act', { action: 'check', ref: box });
    expect(textOf(await call('ui_snapshot'))).toContain('checkbox "Paid only" checked');
  }, 60_000);

  it('reports console errors and failed requests', async () => {
    const snapshot = textOf(await call('ui_snapshot'));
    const breakButton = refFor(snapshot, 'button', 'Break the page');
    const after = textOf(await call('ui_act', { action: 'click', ref: breakButton }));
    // The failed /missing-endpoint request from page load is still in the buffer.
    const logs = textOf(await call('ui_logs', { all: true }));
    expect(`${after}\n${logs}`).toMatch(/intentional boom/);
    expect(logs).toMatch(/404 .*missing-endpoint|missing-endpoint.*404/);
  }, 60_000);

  it('returns a PNG screenshot as an image block', async () => {
    const result = await call('ui_screenshot', { label: 'invoice book' });
    const image = imageOf(result);
    expect(image?.mimeType).toBe('image/png');
    expect(image?.data?.startsWith('iVBORw0KG')).toBe(true);
    expect(textOf(result)).toContain('Screenshot of the viewport');
    expect(textOf(result)).toContain('invoice book');
  }, 60_000);

  it('evaluates page state', async () => {
    const result = await call('ui_eval', { expression: "localStorage.getItem('fixture-ready')" });
    expect(textOf(result)).toContain('yes');
  }, 60_000);

  it('navigates with ui_act goto', async () => {
    const result = await call('ui_act', { action: 'goto', url: app.url });
    expect(textOf(result)).toContain('Navigated to');
    expect(textOf(result)).toContain('Page "Invoice book"');
  }, 60_000);

  it('uses the address the Run session recorded', async () => {
    const dir = runDirOf('scope-run');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({
      pids: [process.pid],
      ports: [],
      url: app.url,
      stopCommand: 'echo stop',
      startedAt: new Date().toISOString(),
    }));

    const runTools = createUiTools({ browser, sessionId: 'session-run', scopeId: 'scope-run', cwd: repoRoot, scopeLabel: 'run' });
    const open = await runTools.find((tool) => tool.name === 'ui_open')!.execute('call-2', {}, undefined, undefined, undefined as never) as unknown as ToolResult;
    const text = textOf(open);
    expect(text).toContain('Address taken from the app Howlness is running');
    expect(text).toContain('Page "Invoice book"');
    await browser.closeSession('session-run');
  }, 60_000);

  it('explains what to do when nothing is listening', async () => {
    const result = await call('ui_open', { url: 'http://127.0.0.1:1/', wait_ms: 300 });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Nothing is listening');
    expect(textOf(result)).toContain('Start the app');
  }, 60_000);

  it('refuses to guess when several dev servers are running', async () => {
    const second = await startFixtureApp();
    try {
      const ambiguous = await probeUniqueApp([app.url, second.url], 3_000);
      expect(ambiguous.url).toBeNull();
      expect(ambiguous.ambiguous).toHaveLength(2);

      const single = await probeUniqueApp([app.url], 1_000);
      expect(single.url).toBe(app.url);
    } finally {
      await second.close();
    }
  }, 30_000);

  it('tells a new session to open a page first', async () => {
    const fresh = createUiTools({ browser, sessionId: 'session-fresh', scopeId: 'scope-ui', cwd: repoRoot, scopeLabel: 'fresh' });
    const result = await fresh.find((tool) => tool.name === 'ui_snapshot')!.execute('call-3', {}, undefined, undefined, undefined as never) as unknown as ToolResult;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Call ui_open first');
  }, 60_000);

  it('attaches to a browser it did not start, and leaves it running', async () => {
    const chrome = await startBrowserWithCdp();
    try {
      const attached = await call('ui_open', { cdp: chrome.endpoint });
      expect(attached.isError, textOf(attached)).toBeFalsy();
      expect(textOf(attached)).toContain('Attached to the browser');
      expect(textOf(attached)).toContain('ui_close detaches');

      await call('ui_act', { action: 'goto', url: app.url });
      expect(textOf(await call('ui_snapshot'))).toContain('Invoice book');

      const closed = await call('ui_close');
      expect(textOf(closed)).toContain('Detached');

      // The window belongs to the user: closing our session must not close it.
      const version = await fetch(`${chrome.endpoint}/json/version`);
      expect(version.ok).toBe(true);
    } finally {
      await chrome.close();
    }
  }, 90_000);
});
