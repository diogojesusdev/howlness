import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { finishApply, pickCodeRepo } from './openspec-repos';

/**
 * The session list of an OpenSpec folder follows MAI Workstation's rules: a session is a card (status dot, stage tag,
 * its iteration as the name until it is named, what it does now), a job stage is one line, the earlier sessions of a
 * change are put away under that change's own Archived toggle, and a restored session comes back and opens.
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

async function expectTagBelowName(name: Locator, tag: Locator): Promise<void> {
  await expect(name).toBeVisible();
  await expect(tag).toBeVisible();
  const titleBox = await name.boundingBox();
  const tagBox = await tag.boundingBox();
  if (!titleBox || !tagBox) throw new Error('Expected both the session name and its stage tag to be laid out');
  expect(tagBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
  expect(tagBox.x).toBeCloseTo(titleBox.x, 0);
}

test('the workspace rail shows stage tags below the names of sessions', async ({ page }) => {
  test.setTimeout(150_000);
  const storeDir = path.join(path.dirname(workspace), `openspec-stage-lines-${test.info().retry}`);
  fs.cpSync(fixture, storeDir, { recursive: true });
  const name = path.basename(storeDir);
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: storeDir });
  await pickCodeRepo(scope.id, 'harden-auth', storeDir);
  await finishApply(scope.id, 'harden-auth');

  const { session: master } = await api<{ session: { id: string } }>('POST', `/api/scopes/${scope.id}/openspec/changes/harden-auth/change-master`, {});
  const title = 'Check expired reset links when users retry sign-in';
  await api('POST', `/api/sessions/${master.id}/message`, {
    text: `[call openspec_run_stage ${JSON.stringify({ stage: 'Code review', name: title })}]`,
  });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, name);
  const showSessions = page.getByRole('button', { name: `Show sessions in ${name}` });
  if (await showSessions.isVisible()) await showSessions.click();
  const group = page.getByRole('list', { name: 'Sessions of harden-auth', exact: true });
  const launched = group.getByRole('button', { name: `Open ${title}`, exact: true });
  const launchedName = launched.locator('.ws-launched-title');
  const launchedTag = launched.locator('.ws-stage-tag');
  await expect(launchedName).toHaveText(title);
  await expect(launchedTag).toContainText('Code review');
  await expectTagBelowName(launchedName, launchedTag);

  const divider = page.getByRole('separator', { name: 'Resize the repos and folders panel' });
  for (let i = 0; i < 7; i++) await divider.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', '200');
  await expectTagBelowName(launchedName, launchedTag);
  await launched.press('Enter');
  await expect(launched).toHaveAttribute('aria-current', 'true');
});

test('the rail lists a change\'s sessions as rows: stage tags, a per-change Archived with Restore, rename', async ({ page }) => {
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

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(storeDir));
  const name = path.basename(storeDir);
  const showSessions = page.getByRole('button', { name: `Show sessions in ${name}` });
  if (await showSessions.isVisible()) await showSessions.click();
  const group = page.getByRole('list', { name: `Sessions in ${name}` })
    .locator('.hz-group', { has: page.locator('.hz-group-label', { hasText: /^harden-auth$/ }) });

  // The sessions of a change are compact rows (49e7e5b): their title and stage tag. The superseded one is put away
  // under the change's own Archived.
  const rows = group.locator('.hz-group-list > .hz-sess:not(.hz-sess-archived-row)');
  await expect(rows).toHaveCount(1, { timeout: 60_000 });
  await expect(rows.first().locator('.hz-sess-stage')).toHaveText('Apply');
  await expect(rows.first().locator('.hz-sess-name')).toHaveText('Apply · harden-auth');
  const archived = group.locator('.hz-sess-archived');
  await expect(archived.locator('.hz-sess-count')).toHaveText('1');
  await expect(group.locator('.hz-group-empty')).toHaveCount(0);

  // Restore (from the archived row's menu) brings it back to the list, and it is not put away again.
  await archived.locator('.hz-archived-toggle').click();
  const gone = group.locator('.hz-sess-archived-row');
  await expect(gone).toHaveCount(1);
  await gone.getByRole('button', { name: /^Actions for / }).click();
  await page.getByRole('menuitem', { name: 'Restore' }).click();
  await expect(rows).toHaveCount(2);
  await expect(archived).toHaveCount(0);

  // A name of the user's own replaces the default title.
  const top = rows.first();
  await top.getByRole('button', { name: 'Rename this session' }).click();
  await group.getByRole('textbox', { name: 'Session name' }).fill('Fix the lint errors');
  await page.keyboard.press('Enter');
  await expect(rows.locator('.hz-sess-name', { hasText: 'Fix the lint errors' })).toHaveCount(1);
  await expect(rows.locator('.hz-sess-name', { hasText: 'Apply · harden-auth' })).toHaveCount(1);
}
