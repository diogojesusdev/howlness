import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { checkCopilotSourceTabs, mockCopilotSources } from './copilot-source-tabs';
import { newSessionFromRail } from './rail-new';
import { checkGitHubNames } from './github-names';
import { checkReviewSessions, checkWorkspaceRename, checkWorkspaceSwitching, checkWorkspacesRailHead, narrowWorkspacesRail } from './workspaces-rail';

/**
 * The desktop shell, in a real Electron window: it starts and supervises the engine, the
 * page reaches it through window.howlness, and the native behaviours (close to tray, zoom
 * hotkeys, one instance per data folder) work. The page itself comes from the Vite server
 * the e2e config already started; the engine is the one the SHELL starts (mock model).
 *
 * Needs `npm run` to have built the shell first (scripts/chat-suite.mjs does) and a display
 * (a desktop session, or xvfb on Linux).
 */

const desktopDir = path.join(process.cwd(), 'apps', 'desktop');
const pageUrl = `http://127.0.0.1:${process.env.E2E_UI_PORT ?? '1421'}`;
const workspace = process.env.E2E_WORKSPACE!;
const scopeName = path.basename(workspace);

type Bridge = {
  engineInfo(): Promise<{ port: number; token: string; node?: string }>;
  nodeStatus(): Promise<{ found: boolean; version: string | null }>;
  notify(title: string, body: string): Promise<void>;
};
const bridgeInfo = (page: Page) => page.evaluate(() => (window as unknown as { howlness: Bridge }).howlness.engineInfo());

let app: ElectronApplication | null = null;
let userData = '';

function shellEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  // A terminal that exports this would start Electron as plain Node.
  delete env.ELECTRON_RUN_AS_NODE;
  // scripts/chat-suite.mjs exports the Node it found for the test servers. Passed on, it would make the shell run
  // its engine on that Node instead of Electron's own, which is what these tests are here to prove, and make
  // nodeStatus() spawn `node --version` with a 10 s timeout that a cold start can miss.
  delete env.HOWLNESS_NODE;
  return {
    ...env,
    HOWLNESS_DEV_URL: pageUrl,
    HOWLNESS_USER_DATA: userData,
    HOWLNESS_FAKE_MODEL: '1',
    HOWLNESS_E2E_HIDDEN: process.env.HOWLNESS_E2E_SHOW_WINDOWS === '1' ? '0' : '1',
    // The engine bundle scripts/chat-suite.mjs already built, as the dev launcher passes its own. Without it the
    // shell runs the engine sources through tsx and every launch compiles the whole engine, which took most of a
    // test's 90 s and made these tests time out.
    ...(process.env.HOWLNESS_ENGINE_ENTRY ? { HOWLNESS_DEV_ENGINE: process.env.HOWLNESS_ENGINE_ENTRY } : {}),
  };
}

const shellArgs = () => ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];

async function launch(extraEnv: Record<string, string> = {}): Promise<{ app: ElectronApplication; page: Page }> {
  const launched = await electron.launch({ cwd: desktopDir, args: shellArgs(), env: { ...shellEnv(), ...extraEnv } });
  app = launched;
  // The shell opens a small loader window first and closes it once the app window is revealed. Wait for that
  // handover as one condition: a single window left, and it is the app page. "One window" alone is also true
  // before the app window exists.
  await launched.firstWindow();
  if (process.env.HOWLNESS_E2E_SHOW_WINDOWS !== '1') {
    expect(await launched.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every((win) => !win.isVisible()))).toBe(true);
  }
  let page: Page | undefined;
  await expect.poll(async () => {
    const count = await launched.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    page = launched.windows().find((candidate) => !candidate.url().startsWith('data:'));
    return count === 1 && page !== undefined;
  }, { timeout: 60_000 }).toBe(true);
  return { app: launched, page: page! };
}

/** Quits the shell, and kills it and the engine it started if it does not quit in time (a shell stuck mid-start). */
async function closeShell(shell: ElectronApplication): Promise<void> {
  const child = shell.process();
  const pid = child.pid;
  const closed = await Promise.race([
    shell.close().then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 15_000).unref()),
  ]);
  if (closed || !pid) return;
  console.warn(`Electron process ${pid} did not close in time; terminating it.`);
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      await expect.poll(
        () => child.exitCode !== null || child.signalCode !== null,
        { timeout: 5_000, message: `Could not stop Electron process ${pid}: ${result.status}` },
      ).toBe(true);
    }
  }
  else child.kill('SIGKILL');
}

test.beforeEach(() => {
  userData = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'howl-desktop-'));
});

test.afterEach(async () => {
  if (app) await closeShell(app);
  app = null;
  // The shell and its engine release their files a moment after they exit (and a sync client or antivirus may
  // hold them a little longer), so a delete right away can fail with EPERM. Retry, then leave the folder: it is
  // inside the run's own folder, and a leftover must not fail a test that passed.
  try {
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (error) {
    console.warn(`left ${userData} behind: ${(error as Error).message}`);
  }
});

test('GitHub display names are readable in the desktop window', async ({}, testInfo) => {
  const { page } = await launch({ HOWLNESS_GH_STUB: path.join(process.cwd(), 'apps', 'engine', 'test', 'helpers', 'fake-gh.mjs') });
  const { port, token } = await bridgeInfo(page);
  const number = 10000 + Date.now() % 10000;
  const response = await fetch(`http://127.0.0.1:${port}/api/reviews`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ url: `https://h.example/acme/widgets/pull/${number}` }),
  });
  expect(response.ok).toBe(true);
  const review = await response.json() as { id: string };
  await checkGitHubNames(page, review.id, number);
  await page.screenshot({ path: testInfo.outputPath('github-display-names.png') });
});

test('chat reading fonts load in the desktop window while code stays monospace', async ({}, testInfo) => {
  const { page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  const { port, token } = await bridgeInfo(page);
  const response = await fetch(`http://127.0.0.1:${port}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: workspace }),
  });
  expect(response.ok).toBe(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.hz-scope', { hasText: scopeName }).first().click();
  await newSessionFromRail(page, page.locator('.hz-scope-row', { hasText: scopeName }).first().locator('.hz-scope-new'));
  const composer = page.getByRole('textbox', { name: 'Message' });
  await composer.fill('Summarise this project. Keep it comfortable to read.');
  await expect(composer).toHaveCSS('font-family', /"Source Sans 3 Variable"/);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const reply = page.locator('.hl-msg-copilot .hl-prose').first();
  await expect(reply).toContainText('the engine is wired correctly', { timeout: 45_000 });
  await expect(page.locator('.ws-bubble').first()).toHaveCSS('font-family', /"Source Sans 3 Variable"/);
  await expect(reply).toHaveCSS('font-family', /"Source Sans 3 Variable"/);
  await expect(reply.locator('strong').first()).toHaveCSS('font-family', /"Source Sans 3 Variable"/);
  await expect(page.locator('.hl-msg-copilot pre code').first()).toHaveCSS('font-family', /monospace/);
  const faces = await page.evaluate(() => document.fonts.load('italic 600 15px "Source Sans 3 Variable"', 'Comfortable ĀŁǽ')
    .then((loaded) => loaded.map((face) => face.status)));
  expect(faces).toEqual(['loaded', 'loaded']);
  await page.screenshot({ path: testInfo.outputPath('chat-reading-font.png') });
  expect(errors).toEqual([]);
});

test('session draft survives tab navigation in the desktop window', async ({}, testInfo) => {
  const { page } = await launch();
  const info = await bridgeInfo(page);
  const response = await fetch(`http://127.0.0.1:${info.port}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${info.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: workspace }),
  });
  expect(response.ok).toBe(true);
  await page.reload();
  await page.locator('.hz-scope', { hasText: scopeName }).first().click();
  await page.getByRole('button', { name: `New session in ${scopeName}` }).click();
  const composer = page.getByRole('textbox', { name: 'Message' });
  await composer.fill('Desktop draft session');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.ws-bubble')).toContainText('Desktop draft session', { timeout: 45_000 });
  await composer.fill('Keep this desktop draft');
  await page.getByRole('button', { name: 'Source control', exact: true }).click();
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: /^Sessions/ }).click();
  await expect(composer).toHaveText('Keep this desktop draft');
  await page.screenshot({ path: testInfo.outputPath('desktop-session-draft.png') });
});

test('configuration source tabs work in the desktop window', async ({}, testInfo) => {
  const { page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  // The persona list starts as the presets of /api/state and Configure reads it again per working folder, so both
  // answers carry the faked sources; the reload is what makes the window read them.
  const personas = ['project', 'copilot'].map((origin) => ({
    id: `${origin}-agent`, name: `${origin}-agent`, description: 'Agent', origin, path: null,
  }));
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), presets: personas } });
  });
  // Configure reads the persona list again per working folder, which is the list it shows.
  await page.route((url) => url.pathname === '/api/agents', (route) => route.fulfill({ json: { agents: personas } }));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  await page.getByRole('button', { name: 'Capabilities', exact: true }).click();
  // An agent file is a persona in howlness, and its list is one row of source tabs (5dc325cf).
  await page.getByRole('tab', { name: /^Personas/ }).click();
  const tabs = page.getByRole('tablist', { name: 'Personas source' });
  const copilot = tabs.getByRole('tab', { name: /^Copilot Personal \d+$/ });
  await expect(copilot).toHaveCSS('cursor', 'pointer');
  await expect(copilot).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.screenshot({ path: testInfo.outputPath('configuration-tabs.png') });
  await copilot.click();
  await expect(copilot).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: /^copilot-agent\b/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('workspace rename has cancel and confirm icons and no double-click shortcut in the desktop window', async ({}, testInfo) => {
  const { page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await checkWorkspaceRename(page, testInfo.outputPath('workspace-rename.png'));
  expect(errors).toEqual([]);
});

test('workspace switching caches checks and folds headers in the desktop window', async ({}, testInfo) => {
  const { page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await checkWorkspaceSwitching(page);
  await page.screenshot({ path: testInfo.outputPath('cached-workspaces.png') });
  expect(errors).toEqual([]);
});

test('PR review sessions appear above archived sessions in the desktop window', async ({}, testInfo) => {
  const { page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await checkReviewSessions(page, testInfo.outputPath('review-sessions.png'));
  expect(errors).toEqual([]);
});

test('Copilot Skills and MCP source tabs work in the desktop window', async ({}, testInfo) => {
  const { page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await mockCopilotSources(page);
  await page.reload();
  await checkCopilotSourceTabs(page);
  await page.screenshot({ path: testInfo.outputPath('copilot-source-tabs.png') });
  expect(errors).toEqual([]);
});

test('a narrow Workspaces rail keeps its collapse button in the desktop window', async ({}, testInfo) => {
  const { app: shell, page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // The workspace puts the rail beside the chat above 1100 CSS px and stacks it full-width below that (workspace.css),
  // where the rail's remembered width does not apply. A small display (a 1024px CI runner) clamps the window under
  // that, so size the window for the side-by-side layout — and if the display still clamps it, zoom out until the
  // page's CSS viewport is wide enough, as the browser spec's 1280px viewport is.
  await shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800));
  await page.waitForTimeout(300);
  const inner = await page.evaluate(() => innerWidth);
  if (inner < 1200) {
    await shell.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(zoom), inner / 1280);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeGreaterThan(1100);
  }
  await narrowWorkspacesRail(page);
  await page.reload();
  await page.screenshot({ path: testInfo.outputPath('workspaces-rail-narrow.png') });
  await checkWorkspacesRailHead(page);
  expect(errors).toEqual([]);
});

test('switches sections without rebuilding the workspace in the desktop window', async ({}, testInfo) => {
  const { page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  const workspacePage = page.getByRole('region', { name: 'Workspace' });
  await expect(workspacePage).toBeVisible({ timeout: 90_000 });
  await workspacePage.evaluate((element) => { element.setAttribute('data-navigation-test', 'retained'); });
  const sections = page.getByRole('navigation', { name: 'Sections' });
  await sections.getByRole('button', { name: /PR Reviews/ }).click();
  await expect(workspacePage).toBeHidden();
  await expect(sections.getByRole('button', { name: /PR Reviews/ })).toHaveClass(/on/);
  await page.waitForTimeout(300);
  await page.screenshot({ path: testInfo.outputPath('reviews-navigation.png') });
  await sections.getByRole('button', { name: 'Workspace' }).click();
  await expect(workspacePage).toBeVisible();
  await expect(workspacePage).toHaveAttribute('data-navigation-test', 'retained');
  await expect(sections.getByRole('button', { name: 'Workspace' })).toHaveClass(/on/);
  await page.waitForTimeout(300);
  await page.screenshot({ path: testInfo.outputPath('workspace-navigation.png') });
  expect(errors).toEqual([]);
});

test('starts the engine itself and the page reaches it through the bridge', async () => {
  const { app: shell, page } = await launch();
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  if (process.env.HOWLNESS_E2E_SHOW_WINDOWS !== '1') {
    expect(await shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every((win) => !win.isVisible()))).toBe(true);
    await shell.evaluate(({ Notification }) => {
      Notification.isSupported = () => true;
      Notification.prototype.show = () => { throw new Error('hidden test sent a notification'); };
    });
    await page.evaluate(() => (window as unknown as { howlness: Bridge }).howlness.notify('test', 'test'));
  }

  const info = await bridgeInfo(page);
  expect(info.port).toBeGreaterThan(0);
  expect(info.token.length).toBeGreaterThan(8);
  // The engine runs on Electron's own Node: nothing has to be installed for it.
  expect(info.node).toMatch(/^v2[2-9]\./);
  const status = await page.evaluate(() => (window as unknown as { howlness: Bridge }).howlness.nodeStatus());
  expect(status.found).toBe(true);

  const health = await fetch(`http://127.0.0.1:${info.port}/api/health?token=${info.token}`);
  expect(health.ok).toBe(true);
  // Its data lives in the folder the shell was told to use.
  expect(fs.readdirSync(userData).length).toBeGreaterThan(0);
});

test('shows the workspace path on the Explorer button instead of in the header', async ({}, testInfo) => {
  const { page } = await launch();
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  const { port, token } = await bridgeInfo(page);
  const scope = await fetch(`http://127.0.0.1:${port}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: workspace }),
  });
  expect(scope.ok).toBe(true);
  await page.reload();
  const row = page.locator('.hz-scope', { hasText: scopeName }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  // One header row (6dff59f): the name, and the path only in tooltips and the icon buttons' labels.
  const header = page.locator('.hz-head');
  await expect(header.getByRole('heading', { name: scopeName })).toBeVisible();
  await expect(header).not.toContainText(workspace);
  const explorer = header.getByRole('button', { name: `Open ${workspace} in the file explorer` });
  await expect(explorer).toBeVisible();
  await explorer.hover();
  await page.screenshot({ path: testInfo.outputPath('workspace-header.png') });
});

test('adds a remote PR from the desktop review form', async ({}, testInfo) => {
  process.env.HOWLNESS_GH_STUB = path.join(process.cwd(), 'apps', 'engine', 'test', 'helpers', 'fake-gh.mjs');
  let page: Page;
  try {
    ({ page } = await launch());
  } finally {
    delete process.env.HOWLNESS_GH_STUB;
  }
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR Reviews/ }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Scope', { exact: true })).toHaveCount(0);
  await page.getByLabel('Pull request link').fill('https://h.example/acme/widgets/pull/5');
  await page.screenshot({ path: testInfo.outputPath('remote-review-form.png') });
  await page.getByRole('button', { name: 'Add', exact: true }).last().click();
  await expect(page.getByRole('heading', { name: 'acme/widgets#5' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a session on the shell-started engine shows compact Markdown questions and round-trips an answer', async ({}, testInfo) => {
  const { page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  const { port, token } = await bridgeInfo(page);

  const scope = await fetch(`http://127.0.0.1:${port}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: workspace }),
  });
  expect(scope.ok).toBe(true);
  await page.reload();

  const row = page.locator('.hz-scope-row', { hasText: scopeName }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await newSessionFromRail(page, row.locator('.hz-scope-new'));
  await page.getByRole('textbox', { name: 'Message' }).fill('[ask] Which approach should I take?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const card = page.locator('.hl-ask');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.locator('.hl-ask-context')).toContainText('mock provider');
  const contextBounds = await card.locator('.hl-ask-context').boundingBox();
  const askBounds = await card.locator('.hl-ask-q').boundingBox();
  expect(contextBounds!.y + contextBounds!.height).toBeLessThan(askBounds!.y);

  await page.evaluate(async () => {
    const modulePath = '/src/lib/store.svelte.ts';
    const { store } = await import(modulePath);
    const item = store.timeline.find((entry: { kind: string }) => entry.kind === 'question');
    item.question.context = 'I checked the **warm amber** palette.';
    item.question.question = 'Three directions:\n\n1. **Howl mark:** a bold curve.\n2. **Moon call:** a crescent.\n3. **Agent links:** a linked-node mark.\n\nWhich **direction** should I develop?';
  });
  await expect(card.locator('.hl-ask-context strong').first()).toHaveText('warm amber');
  await expect(card.locator('.hl-ask-context ol li')).toHaveCount(3);
  await expect(card.locator('.hl-ask-q')).toHaveText('Which direction should I develop?');
  await expect(card.locator('.hl-ask-q strong')).toHaveText('direction');
  const accentWidth = await card.locator('.hl-ask-q').evaluate((element) => parseFloat(getComputedStyle(element).borderLeftWidth));
  expect(accentWidth).toBeGreaterThan(1);
  expect(accentWidth).toBeLessThanOrEqual(2);
  // Question cards were drawn smaller (1d1b5b3, fb37702).
  await expect(card).toHaveCSS('padding', '5px 7px');
  await expect(card).toHaveCSS('row-gap', '4px');
  await expect(card.locator('.hl-ask-choice').first()).toHaveCSS('padding', '3px 4px 3px 7px');
  await page.screenshot({ path: testInfo.outputPath('compact-markdown-question.png') });
  await card.evaluate((element) => { element.style.maxWidth = '560px'; });
  const overflow = await card.evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(overflow).toBe(false);
  await page.getByRole('radio', { name: /The focused change/ }).click();
  // A picked choice is ticked; the answer box (the prompt editor) stays for a note of the reader's own.
  await expect(page.getByRole('radio', { name: /The focused change/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(card).toContainText('The focused change');
  expect(errors).toEqual([]);
});

test('renders compact prompts and readable responses in the desktop window', async ({}, testInfo) => {
  const { page } = await launch();
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  const { port, token } = await bridgeInfo(page);
  const scope = await fetch(`http://127.0.0.1:${port}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: workspace }),
  });
  expect(scope.ok).toBe(true);
  await page.reload();
  const row = page.locator('.hz-scope-row', { hasText: scopeName }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await newSessionFromRail(page, row.locator('.hz-scope-new'));
  await page.getByRole('textbox', { name: 'Message' }).fill('Summarise this project.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.hl-msg-copilot').last()).toContainText('the engine is wired correctly', { timeout: 45_000 });
  const prompt = page.locator('.ws-bubble').first();
  const spacing = await prompt.evaluate((bubble) =>
    bubble.getBoundingClientRect().height - bubble.querySelector('.hl-user-text')!.getBoundingClientRect().height);
  expect(spacing).toBeLessThanOrEqual(12);
  // The agent's text is the --chat-agent-size token: 15.5px since 11e8b566 made replies a little smaller.
  await expect(page.locator('.hl-msg-copilot .hl-prose').first()).toHaveCSS('font-size', '15.5px');
  await prompt.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('chat-readability.png') });
});

test('chooses context sizes for PI and Copilot in the desktop window', async ({}, testInfo) => {
  const { page } = await launch({
    HOWLNESS_COPILOT_ACP_ENTRY: path.resolve('apps', 'engine', 'test', 'helpers', 'fake-copilot-acp.mjs'),
    HOWLNESS_COPILOT_VERSION: '1.0.124',
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  const { port, token } = await bridgeInfo(page);
  const api = async (endpoint: string, body?: object) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/${endpoint}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    expect(response.ok).toBe(true);
    return response.json();
  };
  const scope = await api('scopes', { kind: 'folder', path: workspace });
  expect((await api('models')).models.length).toBeGreaterThan(0);
  await page.reload();
  const row = page.locator('.hz-scope-row', { hasText: scopeName }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await newSessionFromRail(page, row.locator('.hz-scope-new'));
  // The pickers' two lines (label above value) read as one name, so they are found by what they say on hover.
  await page.locator('.hl-pickers .hl-picker-btn[title^="Model"]').click();
  await page.getByRole('menuitem', { name: /^Mock Coder/ }).click();
  const context = page.locator('.hl-pickers .hl-picker-btn[title^="Context"]');
  await context.click();
  await page.getByRole('menuitem', { name: '32k tokens', exact: true }).click();
  await expect(context).toContainText('32k');
  await page.getByRole('textbox', { name: 'Message' }).fill('Use the smaller PI window.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.hl-msg-copilot').last()).toContainText('the engine is wired correctly', { timeout: 45_000 });
  let sessions = (await api(`scopes/${scope.id}/sessions`)).sessions;
  expect(sessions[0].contextLimit).toBe(32_000);
  expect((await api(`sessions/${sessions[0].id}/chat`)).metrics.contextWindow).toBe(32_000);
  await page.reload();
  await expect(context).toContainText('32k', { timeout: 30_000 });
  await context.click();
  await page.getByRole('menuitem', { name: '64k tokens', exact: true }).click();
  await expect(context).toContainText('64k');
  await expect(page.locator('.hl-meta')).toContainText('/64k');
  await page.screenshot({ path: testInfo.outputPath('pi-context.png') });

  await api('settings', { backend: 'copilot' });
  await expect.poll(async () => (await api('state')).backend, { timeout: 30_000 }).toBe('copilot');
  await page.reload();
  await newSessionFromRail(page, row.locator('.hz-scope-new'));
  await context.click();
  await page.getByRole('menuitem', { name: /^Long/ }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill('[model] Report the selected context.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.hl-msg-copilot').last()).toContainText('context=long_context', { timeout: 45_000 });
  sessions = (await api(`scopes/${scope.id}/sessions`)).sessions;
  const copilotSession = sessions.find((session: { backend: string }) => session.backend === 'copilot');
  expect(copilotSession.contextTier).toBe('long_context');
  await context.click();
  await page.getByRole('menuitem', { name: /^Default/ }).click();
  await expect(context).toContainText('Default');
  await page.screenshot({ path: testInfo.outputPath('copilot-context.png') });
  expect(errors).toEqual([]);
});

test('compact spacing leaves room for chat and OpenSpec in the desktop window', async () => {
  const { page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  const { port, token } = await bridgeInfo(page);
  const fixture = path.join(process.cwd(), 'apps', 'engine', 'test', 'fixtures', 'openspec', 'tdd-store');
  const storeDir = path.join(userData, 'spacing-store');
  fs.cpSync(fixture, storeDir, { recursive: true });
  const response = await fetch(`http://127.0.0.1:${port}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: storeDir }),
  });
  expect(response.ok).toBe(true);
  await page.reload();
  const row = page.locator('.hz-scope-row', { hasText: 'spacing-store' }).first();
  await expect(row).toBeVisible();
  await newSessionFromRail(page, row.locator('.hz-scope-new'));
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  // One side panel holds OpenSpec Overview and the session's artifacts as tabs (6c8205b; the progress column is hidden),
  // so the region is the panel. OpenSpec Overview is the first tab and opens by default.
  const openspec = page.getByRole('group', { name: 'Side panels' }).getByRole('region', { name: 'Side panel' });
  await expect(openspec).toBeVisible();
  await expect(openspec.getByRole('tab', { name: /^OpenSpec Overview/ })).toHaveAttribute('aria-selected', 'true');
  await expect(openspec.getByRole('tabpanel', { name: 'OpenSpec Overview' }).locator('.os-change-title')).toBeVisible();
  // A dock panel collapses from its arrow (or title) to a header row, and expands from that row (6c8205b).
  await openspec.getByRole('button', { name: 'Collapse the side panel' }).click();
  const expand = page.getByRole('button', { name: 'Expand the side panel' });
  await expect(expand).toBeVisible();
  await expand.click();
  await expect(openspec.getByRole('tabpanel', { name: 'OpenSpec Overview' }).locator('.os-change-title')).toBeVisible();

  for (const size of [{ width: 1440, height: 900 }, { width: 1100, height: 700 }]) {
    await page.setViewportSize(size);
    await expect.poll(
      () => page.locator('.ws-messages').first().evaluate((element) => element.getBoundingClientRect().height),
    ).toBeGreaterThan(size.height * (size.width > 1100 ? 0.45 : 0.3));
    const layout = await page.evaluate(() => {
      const height = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().height;
      return {
        top: height('.hl-top'),
        tabs: height('.hz-main > .ws-tabs'),
        composer: height('.ws-composer'),
        conversation: height('.ws-messages'),
        // The OpenSpec column is one panel of the side dock (6c8205b): the dock is what spans the chat's height.
        sidebar: height('[role="group"][aria-label="Side panels"]'),
        chat: height('.ws-chat'),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        bottom: window.innerHeight - document.querySelector('.ws-chat')!.getBoundingClientRect().bottom,
      };
    });
    expect(layout.top).toBeLessThanOrEqual(44);
    expect(layout.tabs).toBeLessThanOrEqual(32);
    // The composer now holds the suggestions, the prompt and its row of pickers (9a14031, 9568fd7, cc1670e): about 165px.
    // The room left for the conversation is what matters, checked on the next line.
    expect(layout.composer).toBeLessThanOrEqual(180);
    expect(layout.conversation).toBeGreaterThan(size.height * (size.width > 1100 ? 0.45 : 0.3));
    expect(Math.abs(layout.sidebar - layout.chat)).toBeLessThanOrEqual(2);
    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(layout.bottom).toBeLessThanOrEqual(12);
    expect(layout.bottom).toBeGreaterThanOrEqual(0);
    const screenshot = test.info().outputPath(`compact-${size.width}.png`);
    await page.screenshot({ path: screenshot });
    await test.info().attach(`Compact desktop ${size.width}`, { path: screenshot, contentType: 'image/png' });
  }
  await page.setViewportSize({ width: 700, height: 700 });
  await expect.poll(async () => page.evaluate(() => {
    // A narrow window stacks the side panel above the conversation instead of beside it: the panel's content scrolls
    // inside its own column, so what must hold is that the panel ends where the chat begins and both fit the window.
    const dock = document.querySelector('[role="group"][aria-label="Side panels"]')!.getBoundingClientRect();
    const chat = document.querySelector('.ws-chat')!.getBoundingClientRect();
    const messages = document.querySelector('.ws-messages')!.getBoundingClientRect();
    return dock.height > 0 && dock.bottom <= chat.top + 1 && messages.height > 100 && chat.bottom <= innerHeight;
  })).toBe(true);
  const narrowScreenshot = test.info().outputPath('compact-700.png');
  await page.screenshot({ path: narrowScreenshot });
  await test.info().attach('Compact desktop 700', { path: narrowScreenshot, contentType: 'image/png' });
  await page.getByRole('textbox', { name: 'Message' }).fill('First line\nSecond line\nThird line');
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveText('First line\nSecond line\nThird line');
  expect(errors).toEqual([]);
});

test('closing the window hides it to the tray and keeps the engine running', async () => {
  const { app: shell, page } = await launch();
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  const { port, token } = await bridgeInfo(page);

  const state = await shell.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    win.close();
    return { destroyed: win.isDestroyed(), visible: win.isVisible() };
  });
  expect(state).toEqual({ destroyed: false, visible: false });
  expect((await fetch(`http://127.0.0.1:${port}/api/health?token=${token}`)).ok).toBe(true);
});

test('Ctrl +, Ctrl - and Ctrl 0 zoom the page', async () => {
  const { app: shell, page } = await launch();
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  const zoom = () => shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getZoomLevel());
  // Playwright's page.keyboard talks to the renderer over CDP and never reaches Electron's
  // before-input-event; sendInputEvent goes through the same path as a real key press.
  const press = (keyCode: string) => shell.evaluate(({ BrowserWindow }, code) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents;
    contents.sendInputEvent({ type: 'keyDown', keyCode: code, modifiers: ['control'] });
    contents.sendInputEvent({ type: 'keyUp', keyCode: code, modifiers: ['control'] });
  }, keyCode);

  await press('=');
  await expect.poll(zoom).toBeGreaterThan(0);
  await press('-');
  await press('-');
  await expect.poll(zoom).toBeLessThan(0);
  await press('0');
  await expect.poll(zoom).toBe(0);
});

test('only one copy runs per data folder; a second launch leaves and the first stays', async () => {
  // Two Electron starts in one test: a second cold start of electron.exe has taken over 30 s on a loaded Windows
  // machine, so this test gets more room than the others. The time the second copy took is recorded below.
  test.setTimeout(150_000);
  const { app: shell, page } = await launch();
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });

  const electronBinary = createRequire(import.meta.url)('electron') as string;
  const startedAt = Date.now();
  const second = spawn(electronBinary, shellArgs(), { cwd: desktopDir, env: shellEnv(), stdio: 'ignore', windowsHide: true });
  const code = await new Promise<number | null>((resolve) => {
    const timer = setTimeout(() => { second.kill(); resolve(-1); }, 60_000);
    second.on('exit', (exitCode) => { clearTimeout(timer); resolve(exitCode); });
  });
  test.info().annotations.push({ type: 'second launch exited after', description: `${Date.now() - startedAt} ms` });
  expect(code).toBe(0);
  expect(await shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  if (process.env.HOWLNESS_E2E_SHOW_WINDOWS !== '1') {
    expect(await shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(false);
  }
});

test('quitting stops the engine it started', async () => {
  const { app: shell, page } = await launch();
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  const { port, token } = await bridgeInfo(page);

  await shell.close();
  app = null;
  await expect.poll(async () => {
    try {
      return (await fetch(`http://127.0.0.1:${port}/api/health?token=${token}`)).ok;
    } catch {
      return false;
    }
  }, { timeout: 15_000 }).toBe(false);
});
