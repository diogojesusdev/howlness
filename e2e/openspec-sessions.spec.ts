import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { finishApply, pickCodeRepo } from './openspec-repos';

/**
 * Stage runs show the stage tag, including under Archived, and ordinary sessions still have editable titles.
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
  const text = await response.text();
  expect(response.ok, `${method} ${url} → ${response.status}: ${text}`).toBe(true);
  return JSON.parse(text) as T;
}

async function openScope(page: Page, name: string): Promise<void> {
  const scope = page.locator('.hz-scope', { hasText: name }).first();
  await expect(scope).toBeVisible({ timeout: 20_000 });
  await scope.click();
  await expect(page.locator('h2.hz-name')).toHaveText(name);
}

test('a launched custom stage shows just its stage tag in the rail and chat', async ({ page }) => {
  test.setTimeout(150_000);
  const storeDir = path.join(path.dirname(workspace), `openspec-stage-lines-${test.info().retry}`);
  fs.cpSync(fixture, storeDir, { recursive: true });
  const name = path.basename(storeDir);
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: storeDir });
  await api('PUT', '/api/openspec/config', {
    customStages: [{ name: 'Lint check', step: 'Apply', task: 'Lint the code of {change}.', check: true }],
  });
  await pickCodeRepo(scope.id, 'harden-auth', storeDir);
  await finishApply(scope.id, 'harden-auth');

  const { session: master } = await api<{ session: { id: string } }>('POST', `/api/scopes/${scope.id}/openspec/changes/harden-auth/change-master`, {});
  const title = 'Check expired reset links when users retry sign-in';
  await api('POST', `/api/sessions/${master.id}/message`, {
    text: `[call openspec_run_stage ${JSON.stringify({ stage: 'Lint check', name: title })}]`,
  });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, name);
  const showSessions = page.getByRole('button', { name: `Show sessions in ${name}` });
  if (await showSessions.isVisible()) await showSessions.click();
  const group = page.getByRole('list', { name: 'Sessions of harden-auth', exact: true });
  const launched = group.getByRole('button', { name: 'Open Lint check · harden-auth', exact: true });
  const launchedTag = launched.locator('.ws-stage-tag');
  await expect(launched.locator('.ws-launched-title')).toHaveCount(0);
  await expect(launchedTag).toContainText('Lint check');

  const divider = page.getByRole('separator', { name: 'Resize the repos and folders panel' });
  for (let i = 0; i < 7; i++) await divider.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', '200');
  await expect(launchedTag).toBeInViewport({ ratio: 1 });
  await launched.press('Enter');
  await expect(launched).toHaveAttribute('aria-current', 'true');
  const header = page.locator('.ws-chat-head');
  await expect(header.getByRole('heading', { name: 'Lint check', exact: true })).toBeVisible();
  await expect(header.locator('.hl-session-title')).toHaveCount(0);
  await header.getByRole('button', { name: 'Archive or delete session' }).click();
  await expect(header.getByRole('menuitem', { name: /Rename/ })).toHaveCount(0);
  // The custom stage is app-wide: put the shared configuration back for the tests that follow.
  await api('PUT', '/api/openspec/config', { customStages: [] });
});

test('current and archived stage runs are tag-only and ordinary sessions can still be renamed', async ({ page }) => {
  test.setTimeout(240_000);
  // Each attempt gets its own folder: the engine keeps the sessions of the one before.
  const storeDir = path.join(path.dirname(workspace), `openspec-cards-store-${test.info().retry}`);
  if (!fs.existsSync(storeDir)) fs.cpSync(fixture, storeDir, { recursive: true });
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: storeDir });
  try {
    await walk(page, scope.id, storeDir);
  } finally {
    // The second session asks a question and would keep a slot of the engine busy for the specs that follow.
    const { sessions } = await api<{ sessions: Array<{ id: string; scopeId: string }> }>('GET', '/api/state');
    for (const session of sessions.filter((item) => item.scopeId === scope.id)) {
      await fetch(`${ENGINE}/api/sessions/${session.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${TOKEN}` } });
    }
  }
});

async function walk(page: Page, scopeId: string, storeDir: string): Promise<void> {
  const stage = (name: string) => `/api/scopes/${scopeId}/openspec/changes/harden-auth/stages/${encodeURIComponent(name)}`;

  await pickCodeRepo(scopeId, 'harden-auth', storeDir);
  // Two Apply sessions: the first one finishes, then the second one supersedes it. (Check stages such as Code quality
  // are never put away since c858535: their findings are what the user reads.)
  await finishApply(scopeId, 'harden-auth');
  await api('POST', stage('Apply'), { notes: 'second' });

  // The rail exposes search only once there are more than three workspaces.
  for (const suffix of ['frontend', 'backend', 'docs']) {
    const folder = path.join(path.dirname(storeDir), `search-fixture-${suffix}`);
    fs.mkdirSync(folder, { recursive: true });
    await api('POST', '/api/scopes', { kind: 'folder', path: folder });
  }
  await api('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'An ordinary discussion', title: 'Ordinary discussion' });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(storeDir));
  const name = path.basename(storeDir);
  const showSessions = page.getByRole('button', { name: `Show sessions in ${name}`, exact: true });
  if (await showSessions.isVisible()) await showSessions.click();
  const group = page.getByRole('list', { name: `Sessions in ${name}` })
    .locator('.hz-group', { has: page.locator('.hz-group-label', { hasText: /^harden-auth$/ }) });

  // The older run is put away under the change's own Archived.
  const rows = group.locator('.hz-group-list > .hz-sess:not(.hz-sess-archived-row)');
  await expect(rows).toHaveCount(1, { timeout: 60_000 });
  await expect(rows.first().locator('.hz-sess-stage')).toHaveText('Apply');
  await expect(rows.first().locator('.hz-sess-name')).toHaveCount(0);
  await expect(rows.first().getByRole('button', { name: 'Rename this session' })).toHaveCount(0);
  const archived = group.locator('.hz-sess-archived');
  await expect(archived.locator('.hz-sess-count')).toHaveText('1');
  await expect(group.locator('.hz-group-empty')).toHaveCount(0);

  // Restore (from the archived row's menu) brings it back to the list, and it is not put away again.
  await archived.locator('.hz-archived-toggle').click();
  const gone = group.locator('.hz-sess-archived-row');
  await expect(gone).toHaveCount(1);
  await expect(gone.locator('.hz-sess-name')).toHaveCount(0);
  await expect(gone.locator('.hz-sess-stage')).toHaveText('Apply');
  await gone.hover();
  await gone.getByRole('button', { name: /^Actions for / }).click();
  await page.getByRole('menuitem', { name: 'Restore' }).click();
  await expect(rows).toHaveCount(2);
  await expect(archived).toHaveCount(0);

  await expect(rows.getByRole('button', { name: 'Apply · harden-auth', exact: true })).toHaveCount(2);
  const search = page.getByRole('searchbox', { name: 'Search repos, folders and sessions' });
  await expect(search).toBeVisible();
  await search.fill('Apply · harden-auth');
  await expect(rows).toHaveCount(2);
  await search.fill('No stage matches this');
  await expect(rows).toHaveCount(0);
  await search.fill('');

  const rail = page.getByRole('list', { name: `Sessions in ${name}` });
  const ordinary = rail.locator('.hz-sess').filter({ hasText: 'Ordinary discussion' });
  await ordinary.hover();
  await ordinary.getByRole('button', { name: 'Rename this session' }).click();
  await rail.getByRole('textbox', { name: 'Session name' }).fill('Fix the lint errors');
  await page.keyboard.press('Enter');
  await expect(rail.locator('.hz-sess-name', { hasText: 'Fix the lint errors' })).toHaveCount(1);
  await expect(rows.locator('.hz-sess-name')).toHaveCount(0);
}
