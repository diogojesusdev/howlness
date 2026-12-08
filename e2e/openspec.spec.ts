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
  const row = page.locator('.hz-sess', { hasText: 'Review · add-dark-mode' });
  await expect(row.locator('.hz-sess-stage')).toHaveText('Review');

  // Back in the tab, the change lists its Review session and Review is now running.
  await openspecTab(page).click();
  await page.getByRole('tab', { name: /sessions/ }).click();
  await expect(page.locator('.os-sess', { hasText: 'Review · add-dark-mode' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Propose actions' }).getByRole('button', { name: /Review/ })).toHaveAttribute('title', /Review is (running|waiting for you)/);

  // gated-change has tasks but its review says REVISE: Apply waits, with the reason.
  await list.locator('.os-row', { hasText: 'gated-change' }).click();
  const apply = page.getByRole('group', { name: 'Apply actions' }).getByRole('button', { name: 'Apply', exact: true });
  await expect(apply).toHaveAttribute('aria-disabled', 'true');
  await expect(apply).toHaveAttribute('title', /review verdict is REVISE/);
  await expect(page.locator('.os-wait')).toContainText('the review verdict is REVISE: fix the findings and run Review again');
  await expect(next).toHaveAttribute('aria-disabled', 'true');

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
  await expect(page.locator('.hz-sess.on .hz-sess-stage')).toHaveText('Apply');
  await expect(panel.getByRole('group', { name: 'Apply actions' }).getByRole('button', { name: /Apply/ }).first()).toHaveAttribute('title', /Apply is (running|waiting for you)/);
});
