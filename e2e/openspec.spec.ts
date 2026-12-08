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
  await expect(page.locator('.hz-id h2')).toHaveText(name);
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
