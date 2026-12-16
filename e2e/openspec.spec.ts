import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { PrepareReposResult } from '../packages/protocol/src/index';
import { expandWorkspaceTabs } from './tabs';
import { changeRow, pickChange } from './change-picker';
import { finishApply, pickCodeRepo } from './openspec-repos';

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const plainName = path.basename(workspace);
const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'engine', 'test', 'fixtures', 'openspec', 'tdd-store');
// A writable copy next to the run's workspace, named so the rail row is easy to find.
const storeDir = path.join(path.dirname(workspace), 'openspec-fixture-store');

test.beforeEach(async ({ page }) => {
  await expandWorkspaceTabs(page);
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: TOKEN });
});

async function addScope(dir: string): Promise<string> {
  const response = await fetch(`${ENGINE}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: dir }),
  });
  expect(response.ok).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

async function openScope(page: Page, name: string): Promise<void> {
  const scope = page.locator('.hz-scope', { hasText: name }).first();
  await expect(scope).toBeVisible({ timeout: 20_000 });
  await scope.click();
  await expect(page.locator('h2.hz-name')).toHaveText(name);
  const showSessions = page.getByRole('button', { name: `Show sessions in ${name}` });
  if (await showSessions.isVisible()) await showSessions.click();
}

const views = (page: Page) => page.getByRole('navigation', { name: 'Scope views' });
/** A plain folder's Files tab; an OpenSpec folder calls the same tab OpenSpec artifacts. */
const filesTab = (page: Page) => views(page).getByRole('button', { name: 'Files' });
const openspecTab = (page: Page) => views(page).getByRole('button', { name: 'OpenSpec artifacts' });
/** The OpenSpec progress column of the Sessions tab (MAI Workstation's layout): everything about the change at once. */
const openspecPanel = (page: Page) => page.getByRole('group', { name: 'Side panels' }).getByRole('region', { name: 'OpenSpec', exact: true });

/** The Code header's ⋯ menu (it floats outside the Code region): opens it and picks one item. */
async function codeMenu(page: Page, name: string): Promise<void> {
  await openspecPanel(page).getByRole('region', { name: 'Code', exact: true }).getByRole('button', { name: 'More Code actions' }).click();
  await page.getByRole('menuitem', { name }).click();
}

test('Code detects repos from REPOS.md and adds only the confirmed picks', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const root = path.join(path.dirname(workspace), `repo-candidates-store-${testInfo.retry}`);
  const folder = path.join(root, 'equipment-planning-ui');
  fs.cpSync(fixture, root, { recursive: true });
  fs.rmSync(path.join(root, 'REPOS.md'), { force: true });
  fs.rmSync(path.join(root, 'REPOS.local.md'), { force: true });
  fs.mkdirSync(folder);
  fs.mkdirSync(path.join(root, 'equipment-aggregator-client'));
  const scopeId = await addScope(root);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openScope(page, path.basename(root));
  await pickChange(page, 'harden-auth');
  const code = openspecPanel(page).getByRole('region', { name: 'Code', exact: true });
  const detect = { click: () => codeMenu(page, 'Auto-detect from REPOS.md') };
  const form = code.getByRole('form', { name: 'Repositories from REPOS.md' });
  await detect.click();
  await expect(form).toContainText('No REPOS.md or REPOS.local.md found.');
  await form.screenshot({ path: testInfo.outputPath('repo-candidates-empty.png') });
  await detect.click();

  fs.writeFileSync(path.join(root, 'REPOS.md'), [
    '| Repo | Local path |', '|---|---|',
    '| equipment-planning-ui | ./equipment-planning-ui |',
    '| equipment-aggregator-client-with-a-long-name | ./equipment-aggregator-client |',
    '| unavailable | ./missing |',
  ].join('\n'));
  await detect.click();
  const item = form.getByRole('checkbox', { name: /^equipment-planning-ui/ });
  const submit = form.getByRole('button', { name: 'Add selected repos' });
  await expect(item).not.toBeChecked();
  await expect(submit).toBeDisabled();
  await expect(form).toContainText('unavailable: Local folder not found');
  await item.focus();
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await detect.click();
  await expect(item).toBeVisible();
  await item.focus();
  await page.keyboard.press('Space');
  await expect(item).toBeChecked();
  await form.screenshot({ path: testInfo.outputPath('repo-candidates.png') });
  await page.setViewportSize({ width: 1024, height: 768 });
  await form.screenshot({ path: testInfo.outputPath('repo-candidates-narrow.png') });
  expect(await form.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().includes(`/scopes/${scopeId}/openspec/changes/harden-auth/repos`));
  await submit.click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toEqual({ repos: [{ kind: 'folder', path: folder }] });
  await expect(form).toBeHidden();
  await detect.click();
  await expect(item).toHaveCount(0);
  await expect(form.getByRole('checkbox')).toHaveCount(1);
  expect(pageErrors).toEqual([]);
});

test('Code offers proposal detection before the full repo list', async ({ page }, testInfo) => {
  const root = path.join(path.dirname(workspace), `proposal-candidates-store-${testInfo.retry}`);
  fs.cpSync(fixture, root, { recursive: true });
  const proposal = path.join(root, 'openspec', 'changes', 'harden-auth', 'proposal.md');
  fs.rmSync(proposal);
  fs.rmSync(path.join(root, 'REPOS.local.md'), { force: true });
  const folder = path.join(root, 'fixture-app');
  for (const dir of [folder, path.join(root, 'other-app')]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(root, 'REPOS.md'), '| Repo | Local path |\n|---|---|\n| fixture-app | ./fixture-app |\n| other-app | ./other-app |\n');
  const scopeId = await addScope(root);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openScope(page, path.basename(root));
  await pickChange(page, 'harden-auth');
  const code = openspecPanel(page).getByRole('region', { name: 'Code', exact: true });
  const detect = { click: () => codeMenu(page, 'Auto-detect from proposal.md') };
  const catalog = { click: () => codeMenu(page, 'Auto-detect from REPOS.md') };
  const form = code.getByRole('form', { name: 'Repositories from proposal.md' });
  await code.getByRole('button', { name: 'More Code actions' }).click();
  await expect(page.getByRole('menuitem', { name: /^Auto-detect from/ }).first()).toHaveText('Auto-detect from proposal.md');
  await page.keyboard.press('Escape');
  await detect.click();
  await expect(form).toContainText('No proposal.md found for this change.');
  await code.screenshot({ path: testInfo.outputPath('proposal-picker-empty.png') });
  await catalog.click();
  await expect(form).toBeHidden();
  await expect(code.getByRole('form', { name: 'Repositories from REPOS.md' }).getByRole('checkbox')).toHaveCount(2);

  fs.writeFileSync(proposal, '## Affected Repositories\n- **Primary:** `fixture-app` — update the UI\n');
  await detect.click();
  const item = form.getByRole('checkbox', { name: /^fixture-app/ });
  const submit = form.getByRole('button', { name: 'Add selected repos' });
  await expect(form.getByRole('checkbox')).toHaveCount(1);
  await expect(submit).toBeDisabled();
  await item.focus();
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await detect.click();
  await item.check();
  await code.screenshot({ path: testInfo.outputPath('proposal-picker.png') });
  await page.setViewportSize({ width: 1024, height: 768 });
  await code.screenshot({ path: testInfo.outputPath('proposal-picker-narrow.png') });
  expect(await code.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().includes(`/scopes/${scopeId}/openspec/changes/harden-auth/repos`));
  await submit.click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toEqual({ repos: [{ kind: 'folder', path: folder }] });
  await expect(form).toBeHidden();
});

test('Files shows the whole changed file with a change overview', async ({ page }, testInfo) => {
  const repo = path.join(path.dirname(workspace), `files-diff-${testInfo.retry}`);
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  const file = path.join(repo, 'example.txt');
  const lines = Array.from({ length: 120 }, (_, index) => `Line ${String(index + 1).padStart(3, '0')}`);
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  git('add', 'example.txt');
  git('commit', '-qm', 'Initial file');
  lines[10] = 'First changed line';
  lines[75] = 'Second changed line';
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  await addScope(repo);
  await page.addInitScript(() => localStorage.setItem('howlness.artifacts.diffmode', 'head'));
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(repo));
  await filesTab(page).click();
  await page.locator('.hl-tree-row', { has: page.locator('[title="example.txt"]') }).click();

  const diff = page.getByRole('table', { name: 'Changes in the file' });
  await expect(diff.locator('.fd-add')).toHaveCount(2);
  await expect(diff.locator('.fd-del')).toHaveCount(2);
  await expect(diff.locator('.fd-row').first()).toContainText('Line 001');
  await expect(diff.locator('.fd-row').last()).toContainText('Line 120');
  const overview = page.getByRole('img', { name: /Change locations/ });
  await expect(overview.locator('.fd-marker-add')).toHaveCount(2);
  await expect(overview.locator('.fd-marker-del')).toHaveCount(2);
  expect(await diff.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('full-file-diff.png') });
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(overview).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('full-file-diff-narrow.png') });

  await page.getByRole('button', { name: 'Editor', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Edit example.txt' });
  await editor.fill(`${lines.join('\n')}\nSaved final line\n`);
  await editor.press('Control+s');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Diff', exact: true }).click();
  await expect(diff.locator('.fd-add')).toContainText(['First changed line', 'Second changed line', 'Saved final line']);
  await expect(page.getByText('The diff does not match the displayed file.', { exact: false })).toHaveCount(0);
});

test('the OpenSpec progress column shows a store\'s change, its tasks, its delta, archived changes, and the specs tab', async ({ page }) => {
  // The first navigation of a run waits for Vite to compile the app.
  test.setTimeout(180_000);
  if (!fs.existsSync(storeDir)) fs.cpSync(fixture, storeDir, { recursive: true });
  await addScope(storeDir);
  await addScope(workspace);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible();

  // Both folders have the file view; only the store has a change column and a badge in the rail.
  await openScope(page, plainName);
  await expect(page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Sessions' })).toBeVisible();
  await expect(openspecPanel(page)).toHaveCount(0);
  await expect(filesTab(page)).toBeVisible();
  await expect(page.locator('.hz-scope', { hasText: 'openspec-fixture-store' }).locator('.hz-os-badge')).toBeVisible();
  await openScope(page, 'openspec-fixture-store');
  const panel = openspecPanel(page);
  await expect(panel).toBeVisible();
  await expect(openspecTab(page)).toBeVisible();

  await expect(changeRow(page)).toBeVisible({ timeout: 30_000 });
  await pickChange(page, 'harden-auth');
  await expect(panel.locator('.os-change-title')).toContainText('Harden authentication');
  await expect(panel.locator('.os-stage.current')).toContainText('Apply');

  // Mid-apply: the Tasks bar reads 3/7, and a click opens tasks.md.
  await expect(panel.locator('.ws-checklist-count')).toHaveText('3/7');
  await panel.locator('.ws-checklist').click();
  const tasks = page.getByRole('dialog', { name: 'tasks of harden-auth' });
  await expect(tasks).toBeVisible();
  await tasks.getByRole('button', { name: 'Close' }).click();

  // The files are folded in one row; the delta on auth has one requirement of each kind.
  await panel.getByRole('button', { name: /Files \d+/ }).click();
  await panel.getByRole('group', { name: 'Change files' }).getByRole('button', { name: /^specs( \d+)?$/ }).click();
  const overlay = page.getByRole('dialog', { name: 'specs of harden-auth' });
  for (const label of ['ADDED Password reset', 'MODIFIED Login', 'REMOVED Session timeout', 'RENAMED Sign out']) {
    await expect(overlay.getByRole('article', { name: label })).toBeVisible();
  }
  await overlay.getByRole('button', { name: 'Close' }).click();

  // Archived changes are in the picker; the specs are in Files.
  await changeRow(page).locator('.hz-change-btn').click();
  await expect(changeRow(page).locator('.hz-change-opt.archived', { hasText: 'add-profile-photo' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  // The progress column's Files shortcut is gone (a787512): the workspace tab opens the files.
  await openspecTab(page).click();
  await expect(openspecTab(page)).toHaveClass(/active/);
  await page.getByRole('textbox', { name: 'Filter files by name or path' }).fill('auth/spec.md');
  await page.locator('.hl-tree-row', { has: page.locator('[title="openspec/specs/auth/spec.md"]') }).click();
  const document = page.locator('.hl-split-main');
  for (const requirement of ['Login', 'Logout', 'Session timeout']) await expect(document).toContainText(requirement);
});

// A second copy for the stage flow, with a change whose review asks for a revision. Each attempt gets its own copy
// and scope: a retry runs on the same engine, where the Review session attempt 1 started is still working and keeps
// Next disabled. The retry's name must not contain the first one's, or the rail lookup could find the old scope.
const stagesDirFor = (retry: number) => path.join(path.dirname(workspace), retry === 0 ? 'openspec-stages-store' : `openspec-stages-retry${retry}`);

function seedStagesStore(stagesDir: string): void {
  if (fs.existsSync(stagesDir)) return;
  fs.cpSync(fixture, stagesDir, { recursive: true });
  const gated = path.join(stagesDir, 'openspec', 'changes', 'gated-change');
  fs.cpSync(path.join(stagesDir, 'openspec', 'changes', 'harden-auth'), gated, { recursive: true });
  const tasks = path.join(gated, 'tasks.md');
  fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace(/\[x\]/gi, '[ ]'));
  fs.writeFileSync(path.join(gated, 'review.md'), '# Review: gated-change\n\n1. (blocking) No rollback plan.\n\nVERDICT: REVISE\nCHANGES_APPLIED: n/a\n');
}

test('the rail\'s Change selector replaces the old button: "+ New change…" hands the orchestrator a prompt, and only the shown change keeps its group', async ({ page }) => {
  test.setTimeout(180_000);
  const stagesDir = path.join(path.dirname(workspace), `openspec-picker-${test.info().retry}`);
  seedStagesStore(stagesDir);
  await addScope(stagesDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(stagesDir));
  const panel = openspecPanel(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: '+ New change' })).toHaveCount(0);
  await expect(panel.getByRole('combobox', { name: 'Change' })).toHaveCount(0);

  await pickChange(page, 'add-dark-mode');
  await expect(page.locator('.hz-group-label', { hasText: /^add-dark-mode$/ })).toBeVisible();
  await expect(page.locator('.hz-group-label', { hasText: /^gated-change$/ })).toHaveCount(0);

  const row = changeRow(page);
  await row.locator('.hz-change-btn').click();
  await row.getByRole('button', { name: '+ New change…' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveText('Create a new OpenSpec change: ');
});

test('Next starts the right stage in the Sessions tab, and a closed review gate says why', async ({ page }) => {
  test.setTimeout(180_000);
  const stagesDir = stagesDirFor(test.info().retry);
  seedStagesStore(stagesDir);
  await addScope(stagesDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(stagesDir));
  const panel = openspecPanel(page);

  // add-dark-mode has its design: Next is Review, and it starts at once in the Sessions tab.
  await pickChange(page, 'add-dark-mode');
  const next = panel.locator('.os-next-btn');
  await expect(next).toHaveText(/Next: Review the change and write the tasks/);
  await next.click();
  const views = page.getByRole('navigation', { name: 'Scope views' });
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);
  await expect(page.getByText(/Work on change add-dark-mode \("Add a dark mode"\)/).first()).toBeVisible({ timeout: 30_000 });
  // The rail lists it as a row of the change (49e7e5b): its stage tag, and its default title.
  const row = page.locator('.hz-sess', { has: page.locator('.hz-sess-stage', { hasText: 'Review' }) });
  await expect(row.locator('.hz-sess-name')).toHaveText('Review · add-dark-mode');

  // Review is now running.
  await expect(next).toHaveAttribute('title', /Review: a session is working on it/);
  await expect(next).toBeDisabled();

  // gated-change has tasks but its review says REVISE: Apply waits, with the reason.
  await pickChange(page, 'gated-change');
  await expect(next).toHaveText(/Next: Apply/);
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await expect(next).toHaveAttribute('title', /review verdict is REVISE/);
  await expect(panel.locator('.ws-lock-row')).toContainText('Apply is locked: the review verdict is REVISE: fix the findings and run Review again');

  // The task bar is read-only: the agent ticks its own lines, so tasks.md is left alone.
  await expect(panel.locator('.ws-checklist-count')).toHaveText('0/7');
  expect(fs.readFileSync(path.join(stagesDir, 'openspec/changes/gated-change/tasks.md'), 'utf8')).not.toContain('- [x] 1.1 Write a failing test');
});

test('the Sessions tab of a store has the OpenSpec progress column: progress, tasks, Next and files without leaving the tab', async ({ page }) => {
  test.setTimeout(180_000);
  const panelDir = path.join(path.dirname(workspace), 'openspec-panel-store');
  if (!fs.existsSync(panelDir)) fs.cpSync(fixture, panelDir, { recursive: true });
  // Apply is a code stage: it needs the change's code repos picked first (5024747).
  await pickCodeRepo(await addScope(panelDir), 'harden-auth', panelDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-panel-store');
  const views = page.getByRole('navigation', { name: 'Scope views' });
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);

  const panel = page.getByRole('group', { name: 'Side panels' }).getByRole('region', { name: 'OpenSpec', exact: true });
  await expect(panel).toBeVisible();
  await pickChange(page, 'harden-auth');
  await expect(panel.locator('.os-stage.current')).toContainText('Apply');
  await expect(panel.locator('.ws-checklist-count')).toHaveText('3/7');

  // A file opens over the tab, and closing it leaves the user where they were.
  await panel.getByRole('button', { name: /Files \d+/ }).click();
  await panel.getByRole('group', { name: 'Change files' }).getByRole('button', { name: /proposal$/ }).click();
  const overlay = page.getByRole('dialog', { name: 'proposal of harden-auth' });
  await expect(overlay).toContainText('Harden authentication');
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);
  await overlay.getByRole('button', { name: 'Close' }).click();
  await expect(overlay).toHaveCount(0);

  // Next starts Apply and selects the new session right here.
  await panel.locator('.os-next-btn').click();
  await expect(page.getByText(/Work on change harden-auth \("Harden authentication"\)/).first()).toBeVisible({ timeout: 30_000 });
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);
  await expect(page.locator('.hz-sess.on .hz-sess-stage')).toHaveText('Apply');
  await expect(panel.locator('.os-next-btn')).toHaveAttribute('title', /Apply: a session is working on it|Apply: start it/);

  // The panel's own button collapses it in the side dock (6c8205b), and the strip brings it back.
  await panel.getByRole('button', { name: 'Collapse the OpenSpec progress panel' }).click();
  await expect(panel.getByRole('region', { name: 'OpenSpec progress' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand the OpenSpec progress panel' }).click();
  await expect(panel.getByRole('region', { name: 'OpenSpec progress' })).toBeVisible();
});

test('the Sessions tab drives a change: rail groups with change master cards, the change master from its card, and stale checks', async ({ page }) => {
  test.setTimeout(240_000);
  // A store in its own git repo, its code committed long ago.
  const orchDir = path.join(path.dirname(workspace), 'openspec-orch-store');
  const git = (args: string[], date: string) => execFileSync('git', ['-C', orchDir, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], {
    stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
  if (!fs.existsSync(orchDir)) {
    fs.cpSync(fixture, orchDir, { recursive: true });
    fs.mkdirSync(path.join(orchDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(orchDir, 'src', 'auth.ts'), 'export const login = () => true;\n');
    git(['init', '-q', '-b', 'main'], '2026-01-01T00:00:00Z');
    git(['add', '-A'], '2026-01-01T00:00:00Z');
    git(['commit', '-q', '-m', 'start'], '2026-01-01T00:00:00Z');
  }
  const orchId = await addScope(orchDir);
  // The Checks row shows once Apply has run (12d2e19), and Apply needs the change's code repo picked (5024747): the store
  // folder is its own code repo here.
  await pickCodeRepo(orchId, 'harden-auth', orchDir, orchDir);
  await finishApply(orchId, 'harden-auth');
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-orch-store');

  // The rail groups the folder by change, each with its change master card first, and the workspace's orchestrator on top.
  const rail = page.getByRole('list', { name: 'Sessions in openspec-orch-store' });
  const group = rail.locator('.hz-group', { has: page.locator('.hz-group-label', { hasText: /^harden-auth$/ }) });
  await expect(group.locator('.hz-group-hint')).toContainText('3/7');
  await expect(group.locator('.ws-card.ws-lead.master')).toHaveText(/Change master/);
  await expect(page.getByRole('button', { name: 'Open the orchestrator of openspec-orch-store' })).toHaveText(/Orchestrator/);
  // Only the change the folder shows keeps its group; the others wait behind the Change selector.
  await expect(page.locator('.hz-group-label', { hasText: /^add-dark-mode$/ })).toHaveCount(0);

  // Opening the change master from its card makes the session right here, and the card follows. There is no Start step.
  const panel = page.getByRole('group', { name: 'Side panels' }).getByRole('region', { name: 'OpenSpec', exact: true });
  await pickChange(page, 'harden-auth');
  await group.getByRole('button', { name: 'Open the change master of harden-auth' }).click();
  // A lead session has no title heading, only its badge.
  await expect(page.locator('.ws-chat-head.hl-head-lead.master .hl-lead-badge')).toBeVisible();
  await expect(page.locator('.os-chat-line')).toHaveCount(0);
  await expect(group.locator('.ws-card.ws-lead.master.selected')).toHaveText(/Change master/);

  // Both checks never ran (○). MAI's chips start unticked: "Select outdated" ticks both; untick Code quality and start one.
  const checks = panel.getByRole('group', { name: 'Checks of the code' });
  const review = checks.locator('.ws-run-bubble', { hasText: 'Code review' });
  const quality = checks.locator('.ws-run-bubble', { hasText: 'Code quality' });
  await expect(review.locator('.ws-run-badge')).toHaveText('○');
  await expect(review).toHaveAttribute('aria-pressed', 'false');
  await checks.getByRole('button', { name: 'Select outdated (2)' }).click();
  await expect(review).toHaveAttribute('aria-pressed', 'true');
  await expect(quality).toHaveAttribute('aria-pressed', 'true');
  await quality.click();
  await expect(quality).toHaveAttribute('aria-pressed', 'false');
  await checks.getByRole('button', { name: /Start 1 session/ }).click();
  await expect(page.getByRole('heading', { name: 'Code review', exact: true })).toBeVisible({ timeout: 30_000 });
  const freshReview = checks.locator('.ws-run-bubble.run-fresh', { hasText: 'Code review' });
  await expect(freshReview.locator('.ws-run-badge')).toHaveText('✓', { timeout: 60_000 });
  await expect(freshReview).toHaveAttribute('aria-pressed', 'false');

  // A commit after the review makes it stale: ↻, and "Select outdated" offers it again.
  fs.writeFileSync(path.join(orchDir, 'src', 'auth.ts'), 'export const login = () => false;\n');
  const later = `@${Math.floor(Date.now() / 1000) + 60} +0000`;
  git(['commit', '-q', '-am', 'fix'], later);
  const staleReview = checks.locator('.ws-run-bubble.run-stale', { hasText: 'Code review' });
  await expect(staleReview.locator('.ws-run-badge')).toHaveText('↻', { timeout: 30_000 });
  await expect(staleReview).toHaveAttribute('title', /Out of date: openspec-orch-store changed after the last run at/);
  await expect(checks.getByRole('button', { name: 'Select outdated (2)' })).toBeVisible();
});

test('the OpenSpec progress column shows a change\'s target repos: branch, Prepare for the missing worktree, the PR chip and Open PR', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // A store in its own git repo with a GitHub remote, and the code repo the change names, as a folder scope.
  const root = path.join(path.dirname(workspace), `repo-status-${testInfo.retry}`);
  const reposDir = path.join(root, 'openspec-repos-store');
  const appDir = path.join(root, 'openspec-repos-app');
  const git = (dir: string, args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { stdio: 'pipe' });
  if (!fs.existsSync(appDir)) {
    fs.mkdirSync(path.join(appDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(appDir, 'src', 'index.ts'), 'export const a = 1;\n');
    git(appDir, ['init', '-q', '-b', 'main']);
    git(appDir, ['add', '-A']);
    git(appDir, ['commit', '-q', '-m', 'start']);
  }
  if (!fs.existsSync(reposDir)) {
    fs.cpSync(fixture, reposDir, { recursive: true });
    fs.writeFileSync(path.join(reposDir, 'REPOS.local.md'), `| Name | Local path |\n|---|---|\n| fixture-app | ${appDir} |\n`);
    git(reposDir, ['init', '-q', '-b', 'main']);
    git(reposDir, ['add', '-A']);
    git(reposDir, ['commit', '-q', '-m', 'start']);
    git(reposDir, ['remote', 'add', 'origin', 'https://h.example/acme/specs.git']);
  }
  await addScope(appDir);
  // The change's code repos are picked, no longer read from REPOS.local.md alone (5024747).
  await pickCodeRepo(await addScope(reposDir), 'harden-auth', reposDir, appDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const pickRepoChange = async () => {
    await openScope(page, 'openspec-repos-store');
    const scope = page.locator('.hz-scope-node', { has: page.locator('.hz-scope.active') });
    await scope.getByRole('button', { name: /^harden-auth\b/ }).click();
  };
  await pickRepoChange();

  const panel = page.getByRole('tabpanel', { name: 'OpenSpec progress', exact: true });
  const repos = panel.getByRole('region', { name: 'Repos' });
  // The branch and the pull request chips are in the top bar and Source control, not here.
  await expect(repos.locator('.os-repos-branch')).toHaveCount(0);
  await expect(repos.getByRole('button', { name: 'Pull request #5, open' })).toHaveCount(0);
  // A picked folder is named by its folder.
  const row = repos.locator('.os-repo', { hasText: 'openspec-repos-app' });
  await expect(row.getByRole('button', { name: 'Open openspec-repos-app in VS Code' })).toBeDisabled();
  await expect(row.locator('.os-repo-state')).toHaveText('no worktree yet');

  const preparing = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/changes/harden-auth/repos/prepare'));
  await repos.getByRole('button', { name: /Prepare 1 repo/ }).click();
  const prepared = await preparing;
  expect(prepared.ok()).toBe(true);
  const { repos: result } = await prepared.json() as PrepareReposResult;
  const checkout = result.repos.find((target) => target.name === 'openspec-repos-app');
  expect(checkout).toMatchObject({ state: 'ready', current: 'feat/harden-auth', changed: 0, dir: expect.any(String) });
  if (!checkout?.dir) throw new Error('Prepare did not return a checkout directory');
  const dir = checkout.dir;
  expect(git(dir, ['branch', '--show-current']).toString().trim()).toBe('feat/harden-auth');
  await expect(row.locator('.os-repo-state')).toHaveCount(0);
  await expect(row.getByRole('img', { name: /uncommitted/ })).toHaveCount(0);
  await expect(repos.getByRole('button', { name: /Prepare/ })).toHaveCount(0);

  await expect(row.getByRole('button', { name: 'Open openspec-repos-app in VS Code' })).toBeEnabled();

  // Open PR is offered in the Propose step's menu.
  await panel.getByRole('button', { name: 'Other actions of Propose' }).click();
  const openPr = page.getByRole('menuitem', { name: /Open PR/ });
  await expect(openPr).toBeVisible();
  await expect(openPr).toBeEnabled();
  await page.keyboard.press('Escape');

  fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export const a = 2;\n');
  await page.reload();
  await pickRepoChange();
  const dirty = row.getByRole('img', { name: '1 uncommitted file', exact: true });
  await expect(dirty).toBeVisible();
  await dirty.hover();
  await expect(page.locator('.hl-tooltip')).toHaveText('1 uncommitted file');
  await expect(row.locator('.os-repo-state')).toHaveCount(0);
  await expect(row).not.toContainText('uncommitted');
});
