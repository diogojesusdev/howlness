import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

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
  expect(response.ok, `${method} ${url}`).toBe(true);
  return (await response.json()) as T;
}

async function openScope(page: Page, name: string): Promise<void> {
  const scope = page.locator('.hz-scope', { hasText: name }).first();
  await expect(scope).toBeVisible({ timeout: 20_000 });
  await scope.click();
  await expect(page.locator('.hz-id h2').first()).toHaveText(name);
}

test('the rail lists a change\'s sessions as cards: iterations, one-line jobs, a per-change Archived with Restore, rename', async ({ page }) => {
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

  // Two Code quality sessions: the first one finishes, then the second one supersedes it.
  const first = await api<{ session: { id: string } }>('POST', stage('Code quality'), { notes: 'first' });
  await expect.poll(async () => (await api<{ sessions: Array<{ id: string; state: string }> }>('GET', '/api/state')).sessions.find((item) => item.id === first.session.id)?.state, { timeout: 60_000 }).toBe('idle');
  await api('POST', stage('Code quality'), { notes: 'second' });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(storeDir));
  const name = path.basename(storeDir);
  const showSessions = page.getByRole('button', { name: `Show sessions in ${name}` });
  if (await showSessions.isVisible()) await showSessions.click();
  const group = page.getByRole('list', { name: `Sessions in ${name}` })
    .locator('.hz-group', { has: page.locator('.hz-group-label', { hasText: /^harden-auth$/ }) });

  // The open or newest session is a card with the stage tag; the superseded one is put away under the change's own Archived.
  const cards = group.locator('.hz-card');
  await expect(cards).toHaveCount(1, { timeout: 60_000 });
  await expect(cards.first().locator('.ws-stage-tag')).toContainText('Code quality');
  await expect(cards.first().locator('.ws-card-title')).toContainText('2nd Iteration');
  await expect(cards.first()).toHaveClass(/compact/);
  const archived = group.locator('.hz-sess-archived');
  await expect(archived.locator('.hz-sess-count')).toHaveText('1');
  await expect(group.locator('.hz-group-empty')).toHaveCount(0);

  // Archived: the session keeps its iteration number; Restore brings it back, opens it, and it is not put away again.
  await archived.locator('.hz-archived-toggle').click();
  const gone = group.locator('.hz-card.dim');
  await expect(gone.locator('.ws-card-title')).toContainText('1st Iteration');
  await gone.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(group.locator('.hz-card.selected .ws-card-title')).toContainText('1st Iteration');
  await expect(group.locator('.hz-card')).toHaveCount(2);
  await expect(archived).toHaveCount(0);

  // A name of the user's own replaces the iteration, and the others are renumbered without it.
  const selected = group.locator('.hz-card.selected');
  await selected.locator('.ws-card-title').dblclick();
  await selected.getByRole('textbox', { name: 'Session name' }).fill('Fix the lint errors');
  await page.keyboard.press('Enter');
  await expect(selected.locator('.ws-card-title')).toContainText('Fix the lint errors');
  await expect(group.locator('.hz-card .ws-card-title', { hasText: 'Iteration' })).toContainText('1st Iteration');
}
