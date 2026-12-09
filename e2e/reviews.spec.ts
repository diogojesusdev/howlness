import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
// The fake gh CLI the engine runs with reads the pull request's head from here (see playwright.config.ts).
const headFile = path.join(path.dirname(workspace), 'fake-gh-head.txt');
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);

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
  if (!response.ok) throw new Error(`${method} ${url} → ${response.status}: ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

async function scopeId(): Promise<string> {
  const state = await api<{ scopes: Array<{ id: string; path: string }> }>('GET', '/api/state');
  const found = state.scopes.find((scope) => path.resolve(scope.path) === path.resolve(workspace));
  if (found) return found.id;
  return (await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: workspace })).id;
}

const section = (page: Page, name: string) => page.getByRole('region', { name });

test('the Reviews page stops a run, keeps its history, confirms new commits, and tracks posted comments and threads', async ({ page }) => {
  test.setTimeout(180_000);
  fs.writeFileSync(headFile, OLD);
  // A fresh pull request number per attempt, so a retry does not collide with the first one.
  const number = 100 + (Date.now() % 9000);
  const review = await api<{ id: string }>('POST', '/api/reviews', { scopeId: await scopeId(), url: `https://h.example/acme/widgets/pull/${number}` });
  await api('POST', `/api/reviews/${review.id}/drafts`, { path: 'src/a.ts', line: 2, body: 'Rename b to something clearer' });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR Reviews/ }).click();
  await page.locator('.hl-git-card', { hasText: `acme/widgets#${number}` }).click();
  await expect(page.getByRole('heading', { name: `acme/widgets#${number}` })).toBeVisible();

  // 5.10: start a review, stop it, and find it in the history.
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  const stop = page.getByRole('button', { name: 'Stop', exact: true }).first();
  await expect(stop).toBeVisible({ timeout: 30_000 });
  await stop.click();
  const history = section(page, 'Run history');
  await expect(history.locator('[data-state="stopped"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(history.getByRole('button', { name: 'Discard this run' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review', exact: true })).toBeEnabled();

  // 5.11: the head moved since the draft was written: submitting asks first, then posts.
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.accept();
  });
  await expect(section(page, 'Draft comments').getByText('src/a.ts:2')).toBeVisible();
  fs.writeFileSync(headFile, NEW);
  // The page polls the pull request every 15 seconds: it notices the push and marks the draft whose lines the push edited.
  await expect(page.locator('.hl-fresh[data-fresh="moved"]')).toBeVisible({ timeout: 40_000 });
  await expect(page.locator('[data-draft][data-fresh="invalidated"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Submit review' }).click();
  const posted = section(page, 'Posted comments');
  await expect(posted.locator('[data-posted]')).toHaveCount(1, { timeout: 20_000 });
  expect(dialogs[0]).toMatch(/new commits since a draft was written \(aaaaaaa → bbbbbbb\)/);
  expect(dialogs[1]).toMatch(/Submit 1 line comment/);
  await expect(posted.getByRole('button', { name: 'Open on GitHub' })).toBeVisible();
  await expect(posted.getByRole('button', { name: 'Open the review on GitHub' })).toBeVisible();

  // 5.12: mark the posted comment by hand.
  await posted.getByRole('combobox', { name: 'Addressed status' }).selectOption('addressed');
  await expect(posted.getByText('Addressed (by you)')).toBeVisible();

  // ...and the threads on GitHub: outdated by a later commit, with the author's reply.
  const threads = section(page, 'Threads on GitHub');
  await threads.getByRole('button', { name: 'Load threads' }).click();
  const thread = threads.locator('[data-thread="950"]');
  await expect(thread).toBeVisible();
  await expect(thread.getByText('outdated')).toBeVisible();
  await expect(thread.getByText(/Renamed in the next commit/)).toBeVisible();
  await thread.getByRole('combobox', { name: 'Thread status' }).selectOption('partial');
  await expect(thread.getByText('Partly addressed (by you)')).toBeVisible();
});

test('Post sends one drafted comment to GitHub after one confirmation', async ({ page }) => {
  test.setTimeout(120_000);
  fs.writeFileSync(headFile, OLD);
  const number = 100 + (Date.now() % 9000);
  const review = await api<{ id: string }>('POST', '/api/reviews', { scopeId: await scopeId(), url: `https://h.example/acme/widgets/pull/${number}` });
  await api('POST', `/api/reviews/${review.id}/drafts`, { path: 'src/a.ts', line: 2, body: 'Rename b to something clearer' });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR Reviews/ }).click();
  await page.locator('.hl-git-card', { hasText: `acme/widgets#${number}` }).click();
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.accept();
  });
  const drafts = section(page, 'Draft comments');
  await drafts.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(section(page, 'Posted comments').locator('[data-posted]')).toHaveCount(1, { timeout: 20_000 });
  await expect(drafts.locator('[data-draft]')).toHaveCount(0);
  expect(dialogs).toHaveLength(1);
  expect(dialogs[0]).toMatch(/Post this comment on src\/a\.ts:2 to GitHub now, as you\?/);
  await expect(section(page, 'Posted comments').getByRole('button', { name: 'Open on GitHub' })).toBeVisible();
});
