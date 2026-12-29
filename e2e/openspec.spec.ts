import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { PrepareReposResult } from '../packages/protocol/src/index';
import { changeGroup, openspecPanel, pickChange, showGraph, showOverview } from './change-picker';
import { finishApply, pickCodeRepo } from './openspec-repos';

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const plainName = path.basename(workspace);
const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'engine', 'test', 'fixtures', 'openspec', 'tdd-store');
// A writable copy next to the run's workspace, named so the rail row is easy to find.
const storeDir = path.join(path.dirname(workspace), 'openspec-fixture-store');

test.beforeEach(async ({ page }) => {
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

/**
 * The Code row's suggestions: the repos proposal.md and REPOS.md name are read on their own and merged, and a repo
 * already picked is not suggested again. They are a card of the Code row, not the ⋯ menu of an earlier version.
 */
const suggestedRepos = (page: Page) => openspecPanel(page).getByRole('region', { name: 'Code', exact: true })
  .getByRole('form', { name: 'Suggested repos' });

test('Code suggests the repos REPOS.md names and adds only the confirmed picks', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const root = path.join(path.dirname(workspace), `repo-candidates-store-${testInfo.retry}`);
  const folder = path.join(root, 'widget-planning-ui');
  fs.cpSync(fixture, root, { recursive: true });
  fs.rmSync(path.join(root, 'REPOS.md'), { force: true });
  fs.rmSync(path.join(root, 'REPOS.local.md'), { force: true });
  fs.mkdirSync(folder);
  fs.mkdirSync(path.join(root, 'widget-aggregator-client'));
  const scopeId = await addScope(root);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openScope(page, path.basename(root));
  await pickChange(page, 'harden-auth');
  const code = openspecPanel(page).getByRole('region', { name: 'Code', exact: true });
  const form = suggestedRepos(page);
  // Nothing is named yet: no suggestions, and the row says that no repo is picked.
  await expect(form).toHaveCount(0);
  await expect(code).toContainText('No code repo picked yet');

  fs.writeFileSync(path.join(root, 'REPOS.md'), [
    '| Repo | Local path |', '|---|---|',
    '| widget-planning-ui | ./widget-planning-ui |',
    '| widget-aggregator-client-with-a-long-name | ./widget-aggregator-client |',
    '| unavailable | ./missing |',
  ].join('\n'));
  // The row re-reads the suggestions when REPOS.md lands on disk, without a reload.
  await expect(form).toBeVisible({ timeout: 30_000 });
  const item = form.getByRole('checkbox', { name: /^widget-planning-ui/ });
  const longNamed = form.getByRole('checkbox', { name: /^widget-aggregator-client-with-a-long-name/ });
  const submit = form.getByRole('button', { name: 'Add selected repos' });
  // Every suggestion starts ticked, and a folder that is not there is named instead of offered.
  await expect(item).toBeChecked();
  await expect(longNamed).toBeChecked();
  await expect(form).toContainText('unavailable: Local folder not found');
  await expect(submit).toBeEnabled();
  // Only the confirmed picks are added: the long-named repo is unticked here.
  await longNamed.uncheck();
  await form.screenshot({ path: testInfo.outputPath('repo-candidates.png') });
  await page.setViewportSize({ width: 1024, height: 768 });
  await form.screenshot({ path: testInfo.outputPath('repo-candidates-narrow.png') });
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().includes(`/scopes/${scopeId}/openspec/changes/harden-auth/repos`));
  await submit.click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toEqual({ repos: [{ kind: 'folder', path: folder }] });
  // A picked repo is no longer suggested; the one left out still is.
  await expect(item).toHaveCount(0);
  await expect(longNamed).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test('Code asks the proposal for repos, and merges what REPOS.md names with it', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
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
  // The column still shows the change, though Propose has not written its proposal.
  const panel = openspecPanel(page);
  await expect(panel.locator('.os-change-title')).toHaveText('harden-auth', { timeout: 30_000 });
  const code = panel.getByRole('region', { name: 'Code', exact: true });
  const form = suggestedRepos(page);
  // The Code row is locked until the proposal exists, so nothing is suggested even though REPOS.md names two repos.
  await expect(code).toContainText('Locked until the proposal exists: Propose records the repos this change touches.');
  await expect(form).toHaveCount(0);
  await code.screenshot({ path: testInfo.outputPath('proposal-candidates-empty.png') });

  fs.writeFileSync(proposal, '## Affected Repositories\n- **Primary:** `fixture-app` — update the UI\n');
  // One list: the proposal's repo and REPOS.md's, each row saying where its name came from.
  await expect(form).toBeVisible({ timeout: 30_000 });
  await expect(form.getByRole('checkbox')).toHaveCount(2);
  await expect(form).toContainText('fixture-app');
  await expect(form).toContainText('proposal.md + REPOS.md');
  await expect(form).toContainText('other-app');
  const item = form.getByRole('checkbox', { name: /^fixture-app/ });
  const otherApp = form.getByRole('checkbox', { name: /^other-app/ });
  await expect(otherApp).toBeChecked();
  await otherApp.uncheck();
  await form.screenshot({ path: testInfo.outputPath('proposal-picker.png') });
  await page.setViewportSize({ width: 1024, height: 768 });
  await form.screenshot({ path: testInfo.outputPath('proposal-picker-narrow.png') });
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().includes(`/scopes/${scopeId}/openspec/changes/harden-auth/repos`));
  await form.getByRole('button', { name: 'Add selected repos' }).click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toEqual({ repos: [{ kind: 'folder', path: folder }] });
  await expect(item).toHaveCount(0);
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

  await page.getByRole('radio', { name: 'Editor', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Edit example.txt' });
  await editor.fill(`${lines.join('\n')}\nSaved final line\n`);
  await editor.press('Control+s');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'Diff', exact: true }).click();
  await expect(diff.locator('.fd-add')).toContainText(['First changed line', 'Second changed line', 'Saved final line']);
  await expect(page.getByText('The diff does not match the displayed file.', { exact: false })).toHaveCount(0);
});

test('the OpenSpec Overview column shows a store\'s change, its tasks, its delta, archived changes, and the specs tab', async ({ page }) => {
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
  // A store lands on All changes; the picked change is one tab away (ADR-0077).
  await expect(page.getByRole('tab', { name: /^All changes/ })).toHaveAttribute('aria-selected', 'true');
  await showOverview(page);
  // The progress tab is hidden: the Overview is the side panel's one OpenSpec tab.
  await expect(page.getByRole('tab', { name: 'OpenSpec progress', exact: true })).toHaveCount(0);
  const panel = openspecPanel(page);
  await expect(panel).toBeVisible();
  await expect(openspecTab(page)).toBeVisible();

  await pickChange(page, 'harden-auth');
  await expect(panel.locator('.os-change-title')).toContainText('Harden authentication');
  // Mid-apply: the Tasks bar reads 3/7 at rest, and a click opens tasks.md.
  await expect(panel.locator('.ws-checklist-count')).toHaveText('3/7');
  await panel.locator('.ws-checklist').click();
  const tasks = page.getByRole('dialog', { name: 'tasks of harden-auth' });
  await expect(tasks).toBeVisible();
  await tasks.getByRole('button', { name: 'Close' }).click();

  // The files are folded in one row; the delta on auth has one requirement of each kind.
  await panel.getByRole('button', { name: /\bArtifacts$/ }).click();
  await panel.getByRole('group', { name: 'Change files' }).getByRole('button', { name: /^specs( \d+)?$/ }).click();
  const overlay = page.getByRole('dialog', { name: 'specs of harden-auth' });
  for (const label of ['ADDED Password reset', 'MODIFIED Login', 'REMOVED Session timeout', 'RENAMED Sign out']) {
    await expect(overlay.getByRole('article', { name: label })).toBeVisible();
  }
  await overlay.getByRole('button', { name: 'Close' }).click();

  // Every open change is its own group in the rail; an archived change with no live session has none (c5703232), and
  // the column keeps showing one it was last left on (screens.spec proves that screen).
  await expect(changeGroup(page, 'add-profile-photo')).toHaveCount(0);
  await expect(changeGroup(page, 'harden-auth')).toHaveCount(1);
  // The progress column's Files shortcut is gone (a787512): the workspace tab opens the files.
  await openspecTab(page).click();
  await expect(openspecTab(page)).toHaveClass(/active/);
  await page.getByRole('textbox', { name: 'Search files by name or path' }).fill('auth/spec.md');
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

test('the rail gives every open change its own group, and "New change…" in the workspace header hands the Workspace Master a prompt', async ({ page }) => {
  test.setTimeout(180_000);
  const stagesDir = path.join(path.dirname(workspace), `openspec-picker-${test.info().retry}`);
  seedStagesStore(stagesDir);
  await addScope(stagesDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(stagesDir));
  await pickChange(page, 'add-dark-mode');
  const panel = openspecPanel(page);
  await expect(panel).toBeVisible();
  // The old Change row, its dropdown and the column's own picker are gone: the rail's groups are the way to a change.
  await expect(panel.getByRole('button', { name: '+ New change' })).toHaveCount(0);
  await expect(panel.getByRole('combobox', { name: 'Change' })).toHaveCount(0);

  // Every open change keeps its own group, side by side, and a header click picks that change.
  await expect(changeGroup(page, 'add-dark-mode')).toBeVisible();
  await expect(changeGroup(page, 'gated-change')).toBeVisible();

  // "+ New change…" moved from the rail into the workspace header (c5703232), and it opens the Workspace Master with the
  // prompt ready to edit.
  await page.getByRole('button', { name: 'New change…', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveText('Create a new OpenSpec change: ');
});

test('with a Jira site set, "New change…" reads the PBI first and puts its URL in the Workspace Master prompt', async ({ page }) => {
  test.setTimeout(180_000);
  const dir = path.join(path.dirname(workspace), `openspec-jira-new-${test.info().retry}`);
  fs.cpSync(fixture, dir, { recursive: true });
  const saved = await fetch(`${ENGINE}/api/settings`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jiraBaseUrl: 'https://jira.example.com' }),
  });
  expect(saved.ok).toBe(true);
  try {
    await addScope(dir);
    const link = 'https://jira.example.com/browse/PROJ-7';
    await page.route((url) => url.pathname === '/api/refs/jira', (route) => route.fulfill({ json: {
      key: 'PROJ-7', title: 'Show desk holders in the UI', status: 'In Progress',
      acceptanceCriteria: 'The desk card lists its holders.\n- The list stays in sync.', url: link,
    } }));
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await openScope(page, path.basename(dir));

    await page.getByRole('button', { name: 'New change…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New change from Jira' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox', { name: /Jira ID or link/ }).fill(link);
    await expect(dialog).toContainText('Show desk holders in the UI');
    await expect(dialog).toContainText('The desk card lists its holders.');
    await expect(dialog).toContainText('- The list stays in sync.');
    await dialog.getByRole('button', { name: 'Create change', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Message' })).toHaveText(
      `Create a new OpenSpec change from this Jira PBI: ${link}`,
    );
  } finally {
    await fetch(`${ENGINE}/api/settings`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jiraBaseUrl: null }),
    });
  }
});

test('Next starts the right stage in the Sessions tab, and a closed review gate says why', async ({ page }) => {
  test.setTimeout(180_000);
  const stagesDir = stagesDirFor(test.info().retry);
  seedStagesStore(stagesDir);
  await addScope(stagesDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(stagesDir));
  const panel = openspecPanel(page);

  // add-dark-mode has its design: Next is Review. A stage's prompt goes into the change's draft to be edited first, so
  // the session starts when that prompt is sent -- here at once, and in the Sessions tab.
  await pickChange(page, 'add-dark-mode');
  const next = panel.locator('.os-next-btn');
  await expect(next).toHaveText(/Review/);
  await expect(panel.locator('.cg-lead-line')).toContainText('Check the plan for gaps');
  await next.click();
  const views = page.getByRole('navigation', { name: 'Scope views' });
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);
  await expect(page.getByRole('textbox', { name: 'Message' })).toContainText('Work on change add-dark-mode ("Add a dark mode")');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeVisible({ timeout: 30_000 });
  // The rail lists it as a row of the change (49e7e5b): a stage row shows its stage where a name would be, and the
  // session's own title is the row's label.
  const row = page.locator('.hz-sess', { has: page.locator('.hz-sess-stage', { hasText: /^Review$/ }) });
  await expect(row.getByRole('button', { name: 'Review · add-dark-mode', exact: true })).toBeVisible();

  // Review is now running in the session on screen: the line says so, and no button offers to open what is open.
  await expect(panel.locator('.cg-now')).toContainText(/Review|Working|running/i);
  await expect(panel.locator('.os-next-btn')).toHaveCount(0);

  // gated-change has tasks but its review says REVISE: Next is the Review that fixes it, with the verdict as its reason.
  await pickChange(page, 'gated-change');
  await expect(panel.locator('.cg-next-lead')).toHaveText(/Fix the review findings/);
  await expect(panel.locator('.cg-now')).toContainText(/review verdict is REVISE/);
  // The Review step's own panel says the gate is closed and offers the override.
  await panel.getByRole('button', { name: /^Review:/ }).click();
  await expect(panel.locator('.ws-lock-row')).toContainText('Apply is locked: the review verdict is REVISE: fix the findings and run Review again');
  await panel.getByRole('button', { name: 'Close the step detail' }).click();

  // The task bar is read-only: the agent ticks its own lines, so tasks.md is left alone.
  await expect(panel.locator('.ws-checklist-count')).toHaveText('0/7');
  expect(fs.readFileSync(path.join(stagesDir, 'openspec/changes/gated-change/tasks.md'), 'utf8')).not.toContain('- [x] 1.1 Write a failing test');
});

test('the Sessions tab of a store has the OpenSpec Overview column: progress, tasks, Next and files without leaving the tab', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // A store per attempt: a retry must not inherit the Apply session the first attempt started.
  const panelDir = path.join(path.dirname(workspace), `openspec-panel-store-${testInfo.retry}`);
  if (!fs.existsSync(panelDir)) fs.cpSync(fixture, panelDir, { recursive: true });
  // Apply is a code stage: it needs the change's code repos picked first (5024747).
  await pickCodeRepo(await addScope(panelDir), 'harden-auth', panelDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(panelDir));
  const views = page.getByRole('navigation', { name: 'Scope views' });
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);

  const panel = openspecPanel(page);
  await pickChange(page, 'harden-auth');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.ws-checklist-count')).toHaveText('3/7');
  await expect(panel.getByRole('button', { name: /^Apply:/ })).toBeVisible();

  // A file opens over the tab, and closing it leaves the user where they were.
  await panel.getByRole('button', { name: /\bArtifacts$/ }).click();
  await panel.getByRole('group', { name: 'Change files' }).getByRole('button', { name: /proposal$/ }).click();
  const overlay = page.getByRole('dialog', { name: 'proposal of harden-auth' });
  await expect(overlay).toContainText('Harden authentication');
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);
  await overlay.getByRole('button', { name: 'Close' }).click();
  await expect(overlay).toHaveCount(0);

  // The side dock's own collapse toggle folds the panel away (6c8205b), and the strip brings it back. The toggle lives in
  // the dock's header, outside the column's own region. Checked before a stage runs: a change that starts waiting for the
  // user brings its progress forward, so a collapse during a running stage may be undone by design.
  await page.getByRole('button', { name: 'Collapse the side panel', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand the side panel', exact: true }).click();
  await expect(panel).toBeVisible();

  // Next puts Apply's prompt in the draft; sending it starts Apply and selects the new session right here.
  // The panel has just been remounted: a click that lands while it is still reading is dropped, so it is pressed again.
  await expect(async () => {
    await panel.locator('.os-next-btn').click();
    await expect(page.getByRole('textbox', { name: 'Message' })).toContainText('Work on change harden-auth ("Harden authentication")', { timeout: 25_000 });
  }).toPass({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);
  await expect(page.locator('.hz-sess.on .hz-sess-stage')).toHaveText('Apply');
  // The graph keeps drawing the change, with Apply on it.
  await expect(panel.getByRole('button', { name: /^Apply:/ })).toBeVisible();
});

test('the Sessions tab drives a change: rail groups with Change Master cards, the Change Master from its card, and stale checks', async ({ page }) => {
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

  // The rail groups the folder by change, each with its Change Master card first, and the workspace's Workspace Master on top.
  const rail = page.getByRole('list', { name: 'Sessions in openspec-orch-store' });
  const group = rail.locator('.hz-group', { has: page.locator('.hz-group-label', { hasText: /^harden-auth$/ }) });
  await expect(group.locator('.hz-group-hint')).toContainText('3/7');
  await expect(group.locator('.ws-card.ws-lead.master')).toHaveText(/Change Master/);
  await expect(page.getByRole('button', { name: 'Open the Workspace Master of openspec-orch-store' })).toHaveText(/Workspace Master/);
  // Every open change keeps its own group now: the rail no longer hides the others behind a Change selector.
  await expect(rail.locator('.hz-group-label', { hasText: /^add-dark-mode$/ })).toBeVisible();

  // Opening the Change Master from its card makes the session right here, and the card follows. There is no Start step.
  const panel = openspecPanel(page);
  await pickChange(page, 'harden-auth');
  await group.getByRole('button', { name: 'Open the Change Master of harden-auth' }).click();
  // A lead session has no title heading, only its badge.
  await expect(page.locator('.ws-chat-head.hl-head-lead.master .hl-lead-badge')).toBeVisible();
  await expect(page.locator('.os-chat-line')).toHaveCount(0);
  await expect(group.locator('.ws-card.ws-lead.master.selected')).toHaveText(/Change Master/);
  // The Change Master's rail ⋯ menu carries Clear… too, with the dialog saying its history is deleted and it stays.
  await group.locator('.ws-card.ws-lead.master').hover();
  await group.getByRole('button', { name: 'Actions for Change Master · harden-auth', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Clear…' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Clear…' }).click();
  const clearMaster = page.getByRole('dialog', { name: 'Clear this session' });
  await expect(clearMaster).toContainText('the Change Master stays in the sidebar');
  await page.keyboard.press('Escape');
  await expect(clearMaster).toHaveCount(0);

  // E2E Validation is its own check, listed before the merged "Code Review" row: that one runs Code quality and then
  // Code review as one operation. A check that never ran or went stale starts ticked (the strip offers what is due),
  // so Start has something to run. The Checks strip lives in the Apply step's panel in the Overview.
  await panel.getByRole('button', { name: /^Apply:/ }).click();
  const checks = panel.getByRole('group', { name: 'Checks of the code' });
  const e2e = checks.locator('.ws-run-bubble', { hasText: 'E2E Validation' });
  await expect(e2e.locator('.ws-run-badge')).toHaveAttribute('data-run', 'never');
  await expect(e2e.locator('.ws-check-steps')).toHaveCount(0);
  await expect(e2e).toHaveAttribute('aria-pressed', 'true');
  // Another spec's custom check may be listed too: the stage configuration is one for the whole app.
  expect((await checks.locator('.ws-run-bubble').allTextContents()).length).toBeGreaterThanOrEqual(3);
  expect((await checks.locator('.ws-run-bubble').allTextContents())[0]).toContain('E2E Validation');
  const review = checks.locator('.ws-run-bubble', { hasText: 'Code Review' });
  await expect(review.locator('.ws-run-badge')).toHaveAttribute('data-run', 'never');
  await expect(review.locator('.ws-check-steps')).toHaveText('0/2');
  await expect(review).toHaveAttribute('aria-pressed', 'true');
  // A click drops one: with nothing ticked there is nothing to start.
  await review.click();
  await e2e.click();
  const sonar = checks.locator('.ws-run-bubble', { hasText: 'SonarQube' });
  await sonar.click();
  await expect(review).toHaveAttribute('aria-pressed', 'false');
  await expect(sonar).toHaveAttribute('aria-pressed', 'false');
  await expect(checks.getByRole('button', { name: /^Run \d+ check/ })).toHaveCount(0);
  // Only the merged pair this time, so its first half runs: Code quality.
  await review.click();
  await checks.getByRole('button', { name: /^Run 1 check/ }).click();
  // The pair runs quality first.
  await expect(page.getByRole('heading', { name: 'Code quality', exact: true })).toBeVisible({ timeout: 30_000 });
  const freshReview = checks.locator('.ws-run-bubble.run-fresh', { hasText: 'Code Review' });
  await expect(freshReview.locator('.ws-run-badge')).toHaveAttribute('data-run', 'fresh', { timeout: 60_000 });
  await expect(freshReview.locator('.ws-check-steps')).toHaveText('2/2');
  await expect(freshReview).toHaveAttribute('aria-pressed', 'false');

  // A commit after the run makes it stale: ↻, and the strip ticks it again, so the next Start has it.
  fs.writeFileSync(path.join(orchDir, 'src', 'auth.ts'), 'export const login = () => false;\n');
  const later = `@${Math.floor(Date.now() / 1000) + 60} +0000`;
  git(['commit', '-q', '-am', 'fix'], later);
  const staleReview = checks.locator('.ws-run-bubble.run-stale', { hasText: 'Code Review' });
  await expect(staleReview.locator('.ws-run-badge')).toHaveAttribute('data-run', 'stale', { timeout: 30_000 });
  await expect(staleReview).toHaveAttribute('title', /Out of date: openspec-orch-store changed after the last run at/);
  await expect(staleReview).toHaveAttribute('aria-pressed', 'true');
  // The checks that never ran are still due (E2E Validation, SonarQube), so the stale one joins them.
  await expect(checks.getByRole('button', { name: /^Run [23] checks/ })).toBeVisible();
});

test('the OpenSpec Overview column shows a change\'s target repos: branch, Create worktree for the missing worktree, the PR chip and Open PR', async ({ page }, testInfo) => {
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
    await scope.getByRole('button', { name: /^Open the Change Master of harden-auth\b/ }).click();
  };
  await pickRepoChange();

  const panel = openspecPanel(page);
  await showGraph(page);
  // A picked folder is named by its folder: in the Overview its Code row heads the repo's lane.
  const row = panel.locator('.os-repo', { hasText: 'openspec-repos-app' });
  await expect(row).toBeVisible();
  // The branch and the pull request chips are in the top bar and Source control, not here.
  await expect(panel.locator('.os-repos-branch')).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Pull request #5, open' })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Open openspec-repos-app in VS Code' })).toBeDisabled();
  await expect(row.locator('.os-repo-state')).toHaveText('no worktree yet');

  const preparing = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/changes/harden-auth/repos/prepare'));
  await row.getByRole('button', { name: /Create worktree/ }).click();
  const prepared = await preparing;
  expect(prepared.ok()).toBe(true);
  const { repos: result } = await prepared.json() as PrepareReposResult;
  const checkout = result.repos.find((target) => target.name === 'openspec-repos-app');
  expect(checkout).toMatchObject({ state: 'ready', current: 'feat/harden-auth', changed: 0, dir: expect.any(String) });
  if (!checkout?.dir) throw new Error('Create worktree did not return a checkout directory');
  const dir = checkout.dir;
  expect(git(dir, ['branch', '--show-current']).toString().trim()).toBe('feat/harden-auth');
  await expect(row.locator('.os-repo-state')).toHaveCount(0);
  await expect(row.getByRole('img', { name: /uncommitted/ })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Create worktree/ })).toHaveCount(0);

  await expect(row.getByRole('button', { name: 'Open openspec-repos-app in VS Code' })).toBeEnabled();

  // Open PR is offered in the Propose step's panel (the step menu's actions are listed inline there).
  await showGraph(page);
  await panel.getByRole('button', { name: /^Propose:/ }).click();
  const openPr = panel.locator('.cg-zoom-body').getByRole('button', { name: /Open PR/ });
  await expect(openPr).toBeVisible();
  await expect(openPr).toBeEnabled();
  await panel.getByRole('button', { name: 'Close the step detail' }).click();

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

test('a store nobody worked in opens on one question, and the rest comes with the first change', async ({ page }, testInfo) => {
  const dir = path.join(path.dirname(workspace), `openspec-first-start-${testInfo.retry}`);
  fs.mkdirSync(path.join(dir, 'openspec', 'changes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'openspec', 'config.yaml'), 'schema: spec-driven\n');
  await addScope(dir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(dir));
  await expect(page.getByRole('heading', { name: 'What do you want to change?' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await expect(views(page).getByRole('button', { name: 'Source control' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /^All changes/ })).toHaveCount(0);
  // Nothing is out of reach: the other views wait in More.
  await views(page).getByRole('button', { name: /^More views/ }).click();
  await expect(page.getByRole('menuitem', { name: /^Source control/ })).toBeVisible();
  await page.keyboard.press('Escape');

  const change = path.join(dir, 'openspec', 'changes', 'first-change');
  fs.mkdirSync(change, { recursive: true });
  fs.writeFileSync(path.join(change, 'proposal.md'), '# First change\n\n## Why\n\nTo begin.\n');
  await expect(page.getByRole('tab', { name: /^All changes/ })).toBeVisible();
  await expect(views(page).getByRole('button', { name: 'Source control' })).toBeVisible();
});
