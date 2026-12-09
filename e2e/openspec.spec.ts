import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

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

async function addScope(dir: string): Promise<void> {
  const response = await fetch(`${ENGINE}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: dir }),
  });
  expect(response.ok).toBe(true);
}

async function openScope(page: Page, name: string): Promise<void> {
  const scope = page.locator('.hz-scope', { hasText: name }).first();
  await expect(scope).toBeVisible({ timeout: 20_000 });
  await scope.click();
  await expect(page.locator('.hz-id h2').first()).toHaveText(name);
}

const openspecTab = (page: Page) => page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: /OpenSpec/ });

test('the OpenSpec tab shows a store\'s change, its tasks and its delta', async ({ page }) => {
  // The first navigation of a run waits for Vite to compile the app.
  test.setTimeout(180_000);
  if (!fs.existsSync(storeDir)) fs.cpSync(fixture, storeDir, { recursive: true });
  await addScope(storeDir);
  await addScope(workspace);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Repos & folders' })).toBeVisible();

  // A plain folder gets no tab; the store gets one, and a badge in the rail.
  await openScope(page, plainName);
  await expect(page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Sessions' })).toBeVisible();
  await expect(openspecTab(page)).toHaveCount(0);
  await expect(page.locator('.hz-scope', { hasText: 'openspec-fixture-store' }).locator('.hz-os-badge')).toBeVisible();
  await openScope(page, 'openspec-fixture-store');
  await expect(openspecTab(page)).toBeVisible();
  await openspecTab(page).click();

  const list = page.getByRole('navigation', { name: 'OpenSpec changes' });
  await expect(list.locator('.os-row', { hasText: 'add-dark-mode' })).toBeVisible();
  await list.locator('.os-row', { hasText: 'harden-auth' }).click();
  await expect(page.locator('.os-detail-title h3')).toHaveText('Harden authentication');
  await expect(page.locator('.os-stage.current')).toContainText('Apply');

  // Mid-apply: the tasks tab opens first and reads 3/7.
  await expect(page.getByRole('tab', { name: /tasks/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.os-tasks-count')).toHaveText('3/7');
  await expect(page.locator('.os-task.done')).toHaveCount(3);

  // The delta on auth has one requirement of each kind.
  await page.getByRole('tab', { name: /specs/ }).click();
  for (const label of ['ADDED Password reset', 'MODIFIED Login', 'REMOVED Session timeout', 'RENAMED Sign out']) {
    await expect(page.getByRole('article', { name: label })).toBeVisible();
  }

  // Archived changes and specs are there too.
  await list.getByRole('button', { name: /Archived \(1\)/ }).click();
  await expect(list.locator('.os-row', { hasText: 'add-profile-photo' })).toBeVisible();
  await list.locator('.os-row', { has: page.locator('.os-row-title', { hasText: /^auth$/ }) }).click();
  await expect(page.locator('.os-req-name')).toHaveText(['Login', 'Logout', 'Session timeout']);
});

// A second copy for the stage flow, with a change whose review asks for a revision.
const stagesDir = path.join(path.dirname(workspace), 'openspec-stages-store');

function seedStagesStore(): void {
  if (fs.existsSync(stagesDir)) return;
  fs.cpSync(fixture, stagesDir, { recursive: true });
  const gated = path.join(stagesDir, 'openspec', 'changes', 'gated-change');
  fs.cpSync(path.join(stagesDir, 'openspec', 'changes', 'harden-auth'), gated, { recursive: true });
  const tasks = path.join(gated, 'tasks.md');
  fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace(/\[x\]/gi, '[ ]'));
  fs.writeFileSync(path.join(gated, 'review.md'), '# Review: gated-change\n\n1. (blocking) No rollback plan.\n\nVERDICT: REVISE\nCHANGES_APPLIED: n/a\n');
}

test('Next starts the right stage in the Sessions tab, and a closed review gate says why', async ({ page }) => {
  test.setTimeout(180_000);
  seedStagesStore();
  await addScope(stagesDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-stages-store');
  await openspecTab(page).click();
  const list = page.getByRole('navigation', { name: 'OpenSpec changes' });

  // add-dark-mode has its design: Next is Review, and it starts at once in the Sessions tab.
  await list.locator('.os-row', { hasText: 'add-dark-mode' }).click();
  const next = page.locator('.os-next-btn');
  await expect(next).toHaveText(/Next: Review the change and write the tasks/);
  await next.click();
  const views = page.getByRole('navigation', { name: 'Scope views' });
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);
  await expect(page.getByText(/Work on change add-dark-mode \("Add a dark mode"\)/).first()).toBeVisible({ timeout: 30_000 });
  // The rail lists it as a card: the stage tag, and its iteration as the name until it gets one of its own.
  const row = page.locator('.hz-card', { has: page.locator('.ws-stage-tag', { hasText: 'Review' }) });
  await expect(row.locator('.ws-card-title')).toContainText('1st Iteration');

  // Back in the tab, the change lists its Review session and Review is now running.
  await openspecTab(page).click();
  await page.getByRole('tab', { name: /sessions/ }).click();
  await expect(page.locator('.os-sess', { hasText: 'Review · add-dark-mode' })).toBeVisible();
  await expect(next).toHaveAttribute('title', /Review: a session is working on it/);
  await expect(next).toBeDisabled();

  // gated-change has tasks but its review says REVISE: Apply waits, with the reason.
  await list.locator('.os-row', { hasText: 'gated-change' }).click();
  await expect(next).toHaveText(/Next: Apply/);
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await expect(next).toHaveAttribute('title', /review verdict is REVISE/);
  await expect(page.locator('.os-wait')).toContainText('the review verdict is REVISE: fix the findings and run Review again');
  await expect(page.locator('.ws-lock-row')).toContainText('Apply is locked');

  // Ticking a task writes tasks.md.
  await page.getByRole('checkbox', { name: '1.1 Write a failing test for reset token creation' }).click();
  await expect(page.locator('.os-tasks-count')).toHaveText('1/7');
  expect(fs.readFileSync(path.join(stagesDir, 'openspec/changes/gated-change/tasks.md'), 'utf8')).toContain('- [x] 1.1 Write a failing test');
});

test('the Sessions tab of a store has the OpenSpec panel: progress, tasks, Next and artifacts without leaving the tab', async ({ page }) => {
  test.setTimeout(180_000);
  const panelDir = path.join(path.dirname(workspace), 'openspec-panel-store');
  if (!fs.existsSync(panelDir)) fs.cpSync(fixture, panelDir, { recursive: true });
  await addScope(panelDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-panel-store');
  const views = page.getByRole('navigation', { name: 'Scope views' });
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);

  const panel = page.getByRole('complementary', { name: 'OpenSpec' });
  await expect(panel).toBeVisible();
  await panel.getByRole('combobox', { name: 'Change' }).selectOption('harden-auth');
  await expect(panel.locator('.os-stage.current')).toContainText('Apply');
  await expect(panel.locator('.os-tasks-count')).toHaveText('3/7');
  await expect(panel.locator('.os-verdict-line')).toContainText('APPROVE_WITH_CHANGES');

  // An artifact opens over the tab, and closing it leaves the user where they were.
  await panel.getByRole('button', { name: 'proposal', exact: true }).click();
  const overlay = page.getByRole('dialog', { name: 'proposal of harden-auth' });
  await expect(overlay).toContainText('Harden authentication');
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);
  await overlay.getByRole('button', { name: 'Close' }).click();
  await expect(overlay).toHaveCount(0);

  // Next starts Apply and selects the new session right here.
  await panel.locator('.os-next-btn').click();
  await expect(page.getByText(/Work on change harden-auth \("Harden authentication"\)/).first()).toBeVisible({ timeout: 30_000 });
  await expect(views.getByRole('button', { name: /Sessions/ })).toHaveClass(/active/);
  await expect(panel.locator('.os-sess.on')).toContainText('Apply · harden-auth');
  await expect(page.locator('.hz-card.selected .ws-stage-tag')).toHaveText('Apply');
  await expect(panel.locator('.os-next-btn')).toHaveAttribute('title', /Apply: a session is working on it|Apply: start it/);
});

test('the Sessions tab drives a change: rail groups with orchestrator cards, the orchestrator from its card, and stale checks', async ({ page }) => {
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
  await addScope(orchDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-orch-store');

  // The rail groups the folder by change, each with its orchestrator card first.
  const group = page.locator('.hz-group', { has: page.locator('.hz-group-label', { hasText: /^harden-auth$/ }) });
  await expect(group.locator('.hz-group-hint')).toContainText('3/7');
  await expect(group.locator('.os-orch-card')).toHaveText(/Not started/);
  await expect(page.locator('.hz-group-label', { hasText: /^add-dark-mode$/ })).toBeVisible();

  // Starting the orchestrator from its card opens it right here, and the card follows.
  const panel = page.getByRole('complementary', { name: 'OpenSpec' });
  await panel.getByRole('combobox', { name: 'Change' }).selectOption('harden-auth');
  await group.getByRole('button', { name: 'Start an orchestrator for harden-auth' }).click();
  await expect(page.locator('.hl-session-title')).toHaveText('Orchestrator · harden-auth');
  await expect(page.locator('.os-chat-line')).toContainText('Orchestrating harden-auth');
  await expect(group.locator('.os-orch-card.selected')).toHaveText(/Whole change/);
  await expect(group.getByRole('button', { name: 'Open the orchestrator of harden-auth' })).toBeVisible();

  // Both checks never ran: both are ticked. Run only the code review.
  const checks = panel.getByRole('region', { name: 'Checks' });
  const review = checks.getByRole('checkbox', { name: 'Run Code review' });
  const quality = checks.getByRole('checkbox', { name: 'Run Code quality' });
  await expect(review).toBeChecked();
  await expect(quality).toBeChecked();
  await quality.uncheck();
  await checks.getByRole('button', { name: /Run 1 check/ }).click();
  await expect(page.locator('.hl-session-title')).toHaveText('Code review · harden-auth', { timeout: 30_000 });
  const reviewRow = checks.locator('.os-check', { hasText: 'Code review' });
  await expect(reviewRow.locator('.os-check-mark.fresh')).toHaveText('✓', { timeout: 60_000 });
  await expect(review).not.toBeChecked();

  // A commit after the review makes it stale: ↻, and ticked again.
  fs.writeFileSync(path.join(orchDir, 'src', 'auth.ts'), 'export const login = () => false;\n');
  const later = `@${Math.floor(Date.now() / 1000) + 60} +0000`;
  git(['commit', '-q', '-am', 'fix'], later);
  await expect(reviewRow.locator('.os-check-mark.stale')).toHaveText('↻', { timeout: 30_000 });
  await expect(reviewRow.locator('.os-check-name')).toHaveAttribute('title', /^Out of date: openspec-orch-store changed after the last run at/);
  await expect(review).toBeChecked();
  await expect(checks.locator('.os-checks-stale')).toHaveText('1 out of date');
});

test('the panel shows a change\'s target repos: branch, Prepare for the missing worktree, the PR chip and Open PR', async ({ page }) => {
  test.setTimeout(180_000);
  // A store in its own git repo with a GitHub remote, and the code repo the change names, as a folder scope.
  const reposDir = path.join(path.dirname(workspace), 'openspec-repos-store');
  const appDir = path.join(path.dirname(workspace), 'openspec-repos-app');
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
  await addScope(reposDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-repos-store');

  const panel = page.getByRole('complementary', { name: 'OpenSpec' });
  await panel.getByRole('combobox', { name: 'Change' }).selectOption('harden-auth');
  const repos = panel.getByRole('region', { name: 'Repos' });
  await expect(repos.locator('.os-repos-branch')).toHaveText('feat/harden-auth');
  // The fake gh has open pull request #5 for every branch.
  await expect(repos.getByRole('button', { name: 'Pull request #5, open' })).toBeVisible();
  const row = repos.locator('.os-repo', { hasText: 'fixture-app' });
  await expect(row.locator('.os-repo-state')).toHaveText('no worktree yet');

  await repos.getByRole('button', { name: /Prepare 1 worktree/ }).click();
  await expect(row.locator('.os-repo-state')).toHaveText('on the branch', { timeout: 30_000 });
  await expect(repos.getByRole('button', { name: /Prepare/ })).toHaveCount(0);
  expect(execFileSync('git', ['-C', appDir, 'branch', '--list', 'feat/harden-auth']).toString()).toContain('feat/harden-auth');

  // Open PR is offered in the Propose step's menu, and the change list of the tab carries the PR chip.
  await panel.getByRole('button', { name: 'Other actions of Propose' }).click();
  const openPr = page.getByRole('menuitem', { name: /Open PR/ });
  await expect(openPr).toBeVisible();
  await expect(openPr).toBeEnabled();
  await page.keyboard.press('Escape');
  await openspecTab(page).click();
  const list = page.getByRole('navigation', { name: 'OpenSpec changes' });
  await expect(list.locator('.os-row', { hasText: 'harden-auth' }).locator('.os-row-pr')).toHaveText('#5');
});
