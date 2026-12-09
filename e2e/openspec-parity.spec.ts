import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * OpenSpec Phase 5 parity in the Sessions tab's panel: the folder's Memory
 * section lists a saved note and deletes it (5.1), and the change picker says
 * "needs you" when a session of the change asks a question (5.6).
 */
const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'engine', 'test', 'fixtures', 'openspec', 'tdd-store');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: TOKEN });
});

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`${ENGINE}${url}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.ok, `${method} ${url}`).toBe(true);
  return (await response.json()) as T;
}

/** A fresh copy of the fixture store, added as a folder scope. */
async function storeScope(name: string): Promise<{ id: string }> {
  const dir = path.join(path.dirname(workspace), name);
  if (!fs.existsSync(dir)) fs.cpSync(fixture, dir, { recursive: true });
  return api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: dir });
}

async function openScope(page: Page, name: string): Promise<void> {
  const scope = page.locator('.hz-scope', { hasText: name }).first();
  await expect(scope).toBeVisible({ timeout: 20_000 });
  await scope.click();
  await expect(page.locator('.hz-id h2').first()).toHaveText(name);
}

/** A tab of the OpenSpec side panel (Change, Code, Sessions, Store). */
async function panelTab(page: Page, name: 'Change' | 'Code' | 'Sessions' | 'Store'): Promise<void> {
  const tab = page.getByRole('complementary', { name: 'OpenSpec' }).getByRole('tablist', { name: 'OpenSpec panel' }).getByRole('tab', { name: new RegExp(`^${name}`) });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

test('the Memory section lists a saved note, adds one and deletes it', async ({ page }) => {
  test.setTimeout(180_000);
  const scope = await storeScope('openspec-memory-store');
  await api('POST', `/api/scopes/${scope.id}/openspec/memory`, { text: 'The API listens on port 4777', priority: 'high' });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-memory-store');
  const panel = page.getByRole('complementary', { name: 'OpenSpec' });
  // Memory belongs to the whole folder: Store tab, Memory section.
  await panelTab(page, 'Store');
  await panel.getByRole('group', { name: 'Store sections' }).getByRole('button', { name: 'Memory' }).click();
  const memory = panel.getByRole('region', { name: 'Memory' });
  const toggle = memory.getByRole('button', { name: /Memory/ }).first();
  await expect(toggle).toContainText('1/40');
  await toggle.click();
  const list = memory.getByRole('list', { name: 'Memories' });
  await expect(list).toContainText('The API listens on port 4777');
  await expect(list.getByRole('combobox', { name: 'Priority' })).toHaveValue('high');

  await memory.getByRole('textbox', { name: 'New memory' }).fill('Prefer small pull requests');
  await memory.getByRole('button', { name: 'Add' }).click();
  await expect(list).toContainText('Prefer small pull requests');
  await expect(toggle).toContainText('2/40');

  await memory.getByRole('button', { name: 'Delete memory: The API listens on port 4777' }).click();
  await expect(list).not.toContainText('The API listens on port 4777');
  await expect(toggle).toContainText('1/40');
  const saved = await api<{ memories: Array<{ text: string; by: string }> }>('GET', `/api/scopes/${scope.id}/openspec/memory`);
  expect(saved.memories).toEqual([expect.objectContaining({ text: 'Prefer small pull requests', by: 'user' })]);
});

test('the Memory tab of a plain folder adds, re-prioritises and deletes a note', async ({ page }) => {
  test.setTimeout(180_000);
  // A fresh folder per attempt: the scope id comes from the path, so a retry must not inherit notes.
  const name = `memory-tab-folder-${Date.now()}`;
  const dir = path.join(path.dirname(workspace), name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), '# memory tab folder\n');
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: dir });
  await api('POST', `/api/scopes/${scope.id}/memory`, { text: 'The API listens on port 4777', priority: 'high' });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, name);
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Memory' }).click();

  const list = page.getByRole('list', { name: 'Memories' });
  await expect(list).toContainText('The API listens on port 4777');
  await expect(list.getByRole('combobox', { name: 'Priority' })).toHaveValue('high');

  const add = page.getByRole('group', { name: 'Add a memory' });
  await add.getByRole('textbox', { name: 'New memory' }).fill('Prefer small pull requests');
  await add.getByRole('combobox', { name: 'New memory priority' }).selectOption('low');
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(list).toContainText('Prefer small pull requests');
  await expect(list.getByRole('combobox', { name: 'Priority' })).toHaveCount(2);

  // Editing a note in place, then re-prioritising it from the row.
  await list.getByRole('button', { name: 'Prefer small pull requests', exact: true }).click();
  const editing = page.getByRole('textbox', { name: 'Edit memory' });
  await editing.fill('Prefer small, focused pull requests');
  await editing.press('Control+Enter');
  await expect(list).toContainText('Prefer small, focused pull requests');
  const row = list.locator('li', { hasText: 'Prefer small, focused pull requests' });
  await row.getByRole('combobox', { name: 'Priority' }).selectOption('normal');
  await expect(row.getByRole('combobox', { name: 'Priority' })).toHaveValue('normal');

  await page.getByRole('button', { name: 'Delete memory: The API listens on port 4777' }).click();
  await expect(list).not.toContainText('The API listens on port 4777');
  const saved = await api<{ memories: Array<{ text: string; priority: string; by: string }> }>('GET', `/api/scopes/${scope.id}/memory`);
  expect(saved.memories).toEqual([expect.objectContaining({ text: 'Prefer small, focused pull requests', priority: 'normal', by: 'user' })]);
});

test('the change picker says "needs you" when a session of the change asks a question', async ({ page }) => {
  test.setTimeout(180_000);
  const scope = await storeScope('openspec-needs-store');
  const base = `/api/scopes/${scope.id}/openspec`;

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-needs-store');
  const panel = page.getByRole('complementary', { name: 'OpenSpec' });
  const picker = panel.getByRole('combobox', { name: 'Change' });
  await picker.selectOption('add-dark-mode');
  await expect(panel.locator('.os-needs-badge')).toHaveCount(0);

  // A stage session of harden-auth asks a question while add-dark-mode is shown.
  await api('POST', `${base}/changes/harden-auth/stages/Code%20quality`, { notes: '[ask]' });
  const other = panel.getByRole('group', { name: 'Other changes that need you' }).getByRole('button', { name: 'harden-auth needs you' });
  await expect(other).toBeVisible({ timeout: 60_000 });
  await expect(picker.locator('option[value="harden-auth"]')).toHaveText(/needs you/);

  // Picking it shows the badge next to the picker.
  await other.click();
  await expect(picker).toHaveValue('harden-auth');
  await expect(panel.locator('.os-field-label .os-needs-badge')).toHaveText(/needs you/);
});
