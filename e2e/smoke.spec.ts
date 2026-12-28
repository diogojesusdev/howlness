import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { openspecPanel, pickChange } from './change-picker';
import { openPicker, openSettings, promptSettings } from './tabs';

/**
 * The smoke set: the main flows, run on every push, and a release waits for it (ADR-0039). The other specs are run on
 * demand. Keep it small and sure:
 *  - one test per flow a user cannot do without, and no second test of the same flow;
 *  - no pixel, size, position or style checks, and no fixed sleeps: assert what the user can see or do;
 *  - every test makes its own workspace, with its own names, so no test depends on what ran before it;
 *  - no retries: a test that fails once in a while is fixed or removed.
 */
test.describe.configure({ retries: 0, timeout: 150_000 });

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'engine', 'test', 'fixtures', 'openspec', 'tdd-store');
const SLOW = { timeout: 60_000 };

const pageErrors: string[] = [];

/** Points the page at the engine this run started, regardless of Vite's env. */
async function connect(page: Page): Promise<void> {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT ?? 8796), token: TOKEN });
}

/** Vite compiles the page on its first load, which takes a minute on a cold CI runner: not part of any test's time. */
test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await browser.newPage();
  await connect(page);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 180_000 });
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 180_000 });
  await page.close();
});

test.beforeEach(async ({ page }) => {
  pageErrors.length = 0;
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await connect(page);
});

test.afterEach(() => {
  expect(pageErrors, 'the page threw no errors').toEqual([]);
});

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`${ENGINE}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url} → ${response.status}: ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { stdio: 'pipe' });

/**
 * A new git repository next to the run's workspace, registered as a workspace of its own. It is its own repository so
 * that nothing a session does reaches the howlness checkout the run folder is in.
 */
async function newWorkspace(name: string, fill?: (dir: string) => void): Promise<{ id: string; dir: string; name: string }> {
  // Repeated runs (--repeat-each) get folders of their own too.
  const dir = path.join(path.dirname(workspace), `smoke-${name}-${test.info().repeatEachIndex}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n`);
  fill?.(dir);
  execFileSync('git', ['init', '-q', '-b', 'smoke-branch', dir], { stdio: 'pipe' });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'start');
  const { id } = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: dir });
  return { id, dir, name: path.basename(dir) };
}

async function open(page: Page, name: string): Promise<void> {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.locator('.hz-scope', { hasText: name }).first().click();
  await expect(page.locator('h2.hz-name')).toHaveText(name, SLOW);
}

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' });
const send = (page: Page) => page.getByRole('button', { name: 'Send', exact: true });
const stop = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true });

/**
 * The + on the workspace's row, then the first message. `approvals` picks a permission mode first: the default is Auto
 * (ADR-0057), where the mock's judge allows the call and no approval card shows, so a test that needs the card picks
 * a mode that asks the user.
 */
async function startSession(page: Page, name: string, prompt: string, approvals?: string): Promise<void> {
  await page.locator('.hz-scope-row', { hasText: name }).first().locator('.hz-scope-new').click();
  if (approvals) {
    await openPicker(page, 'approvals');
    await page.getByRole('menuitem', { name: new RegExp(`^${approvals}`) }).click();
    await page.keyboard.press('Escape');
    await expect(promptSettings(page)).toContainText(approvals);
  }
  await composer(page).fill(prompt);
  await send(page).click();
}

/** The reply shows and the turn has ended (the Stop button goes). */
async function replied(page: Page, text: string): Promise<void> {
  await expect(page.locator('.hl-msg-copilot').last()).toContainText(text, SLOW);
  await expect(stop(page)).toHaveCount(0, SLOW);
}

test('a prompt and a follow-up get replies, and both are there after a reload', async ({ page }) => {
  const space = await newWorkspace('chat');
  await open(page, space.name);
  await startSession(page, space.name, 'Summarise this project.');
  await replied(page, 'the engine is wired correctly');
  await composer(page).fill('And now the second message.');
  await send(page).click();
  // The second reply, not what the first turn left on screen: a reload right after Send would cancel the request.
  await expect(page.locator('.hl-msg-copilot')).toHaveCount(2, SLOW);
  await replied(page, 'mock provider');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.ws-bubble')).toHaveCount(2, SLOW);
  await expect(page.locator('.hl-msg-copilot').first()).toContainText('the engine is wired correctly');
});

test('a tool call waits for approval and runs once allowed', async ({ page }) => {
  const space = await newWorkspace('approval');
  await open(page, space.name);
  await startSession(page, space.name, '[tool] run something', 'Allow reads');
  await expect(page.locator('.hl-approval')).toContainText('bash', SLOW);
  await page.getByRole('button', { name: 'Allow for this session' }).click();
  await replied(page, 'tool call finished');
  // The finished work is folded into its chapter: its head opens the steps.
  await page.locator('.hl-chapter-head').click();
  await expect(page.locator('.hl-tool').first()).toContainText('hello from the mock provider', SLOW);
});

test('a question from the agent is answered and the turn goes on', async ({ page }) => {
  const space = await newWorkspace('question');
  await open(page, space.name);
  await startSession(page, space.name, '[ask] Which approach should I take?');
  const card = page.locator('.hl-ask');
  await expect(card).toContainText('Which approach', SLOW);
  await page.getByRole('radio', { name: /The focused change/ }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(card).toContainText('The focused change');
  await replied(page, 'mock provider');
});

test('a turn can be stopped, and what waited for approval does not run', async ({ page }) => {
  // A turn waiting for approval cannot end by itself, so there is no race between the reply and the Stop button.
  const space = await newWorkspace('stop');
  await open(page, space.name);
  await startSession(page, space.name, '[tool] run something', 'Allow reads');
  await expect(page.locator('.hl-approval')).toContainText('bash', SLOW);
  await stop(page).click();
  await expect(stop(page)).toHaveCount(0, SLOW);
  await expect(page.getByRole('button', { name: 'Allow for this session' })).toHaveCount(0);
  await expect(composer(page)).toBeEditable();
});

test('the model picked before sending is the one the session uses', async ({ page }) => {
  const space = await newWorkspace('model');
  await open(page, space.name);
  await page.locator('.hz-scope-row', { hasText: space.name }).first().locator('.hz-scope-new').click();
  await openPicker(page, 'model');
  const item = page.locator('.hl-picker-item:not(.on)').first();
  await item.click();
  await page.keyboard.press('Escape');
  const picked = (await promptSettings(page).innerText()).trim();
  await composer(page).fill('Use the picked model.');
  await send(page).click();
  await replied(page, 'mock provider');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(promptSettings(page)).toHaveText(picked, SLOW);
});

test('search finds a session and opens it', async ({ page }) => {
  const space = await newWorkspace('search');
  await open(page, space.name);
  await startSession(page, space.name, 'Findable zebra session');
  await replied(page, 'mock provider');
  const elsewhere = await newWorkspace('search-elsewhere');
  await open(page, elsewhere.name);
  await page.keyboard.press('Control+p');
  await page.getByRole('combobox', { name: 'Search howlness' }).fill('zebra');
  await page.getByRole('option', { name: /zebra/i }).first().click();
  await expect(page.locator('.ws-bubble').first()).toContainText('Findable zebra session', SLOW);
});

test('the Files tab opens a file of the workspace', async ({ page }) => {
  const space = await newWorkspace('files', (dir) => fs.writeFileSync(path.join(dir, 'hello.ts'), 'export const greeting = "smoke-hello";\n'));
  await open(page, space.name);
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Files', exact: true }).click();
  await page.locator('[data-path="hello.ts"] .hl-tree-row').click();
  await expect(page.getByText('smoke-hello')).toBeVisible(SLOW);
});

test('Source control shows the branch and what is not committed', async ({ page }) => {
  const space = await newWorkspace('git');
  fs.writeFileSync(path.join(space.dir, 'changed.txt'), 'not committed\n');
  await open(page, space.name);
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Source control', exact: true }).click();
  const column = page.locator('.scm-col').first();
  await expect(column).toContainText('smoke-branch', SLOW);
  await expect(column).toContainText('1 uncommitted', SLOW);
  await expect(column).toContainText('changed.txt', SLOW);
});

test('an OpenSpec change shows its steps, and Next starts its stage', async ({ page }) => {
  const space = await newWorkspace('openspec', (dir) => {
    fs.cpSync(fixture, dir, { recursive: true });
    const change = path.join(dir, 'openspec', 'changes', 'smoke-change');
    fs.mkdirSync(path.join(change, 'specs', 'theme'), { recursive: true });
    fs.writeFileSync(path.join(change, '.openspec.yaml'), 'schema: spec-driven\ncreated: 2026-12-02\n');
    fs.writeFileSync(path.join(change, 'proposal.md'), '# Add a smoke theme\n\n## Why\n\nA change to start a stage of.\n');
    fs.writeFileSync(path.join(change, 'specs', 'theme', 'spec.md'), '## ADDED Requirements\n\n### Requirement: Theme\nThe app SHALL offer a theme.\n\n#### Scenario: Pick it\n- **WHEN** a user picks it\n- **THEN** it is used\n');
    fs.writeFileSync(path.join(change, 'design.md'), '## Context\n\nOne toggle.\n');
  });
  await open(page, space.name);
  await pickChange(page, 'smoke-change');
  const panel = openspecPanel(page);
  await expect(panel.getByRole('button', { name: /^Propose:/ })).toBeVisible(SLOW);
  const next = panel.locator('.os-next-btn').first();
  await expect(next).toHaveText(/Next: .*Review/, SLOW);
  await next.click();
  await expect(composer(page)).toContainText('Work on change smoke-change', SLOW);
  await send(page).click();
  await expect(page.locator('.hz-sess.on .hz-sess-stage')).toHaveText('Review', SLOW);
});

test('a pull request added by its link shows its diff', async ({ page }) => {
  // A repository name no other test uses: a review is matched to any registered folder of the same repository.
  const number = 41 + test.info().repeatEachIndex;
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR reviews/ }).click();
  const form = page.getByRole('form', { name: 'Add a pull request' });
  // With no review yet the form is already open; otherwise a button opens it. It can also show for a moment while the
  // reviews are still being read, so the steps are tried again until they go through.
  const add = page.getByRole('button', { name: 'Add a pull request', exact: true });
  await expect(async () => {
    if (!await form.isVisible()) await add.click({ timeout: 2_000 });
    await form.getByLabel('Pull request link or Jira key').fill(`https://h.example/smoke/review-only/pull/${number}`, { timeout: 2_000 });
    await form.getByRole('button', { name: 'Add', exact: true }).click({ timeout: 2_000 });
  }).toPass(SLOW);
  await page.getByRole('button', { name: `smoke/review-only #${number}`, exact: true }).click();
  await expect(page.locator('[data-file="src/a.ts"]')).toBeVisible(SLOW);
});

test('Settings opens every section', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openSettings(page, 'Models');
  const tabs = page.getByRole('tablist', { name: 'Settings sections' }).getByRole('tab');
  const count = await tabs.count();
  expect(count).toBeGreaterThan(8);
  for (let index = 0; index < count; index += 1) {
    await tabs.nth(index).click();
    await expect(tabs.nth(index)).toHaveAttribute('aria-selected', 'true');
  }
});
