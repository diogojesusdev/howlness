import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { AppState } from '@howlness/protocol';
import { checkGitHubNames } from './github-names';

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

async function prepareRepo(scopeId: string): Promise<void> {
  const state = await api<{ scopes: Array<{ id: string; path: string }> }>('GET', '/api/state');
  const repo = state.scopes.find((scope) => scope.id === scopeId)!;
  fs.mkdirSync(repo.path, { recursive: true });
  if (!fs.existsSync(path.join(repo.path, '.git'))) execFileSync('git', ['init', '-q', repo.path]);
}

const section = (page: Page, name: string) => page.getByRole('region', { name });
/** Picks an option of a UI-kit Select: a button named "<label>: <value>" that opens a list of options. */
async function choose(page: Page, scope: Locator, label: string, option: string) {
  await scope.getByRole('button', { name: new RegExp(`^${label}:`) }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
async function startReview(page: Page) {
  await page.getByRole('button', { name: 'AI code review', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'AI code review' });
  await expect(dialog.getByText('One reviewer reads the PR', { exact: false })).toBeVisible();
  await expect(dialog.getByText('Two independent reviewers', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Start review', exact: true }).click();
}

test('shows clean GitHub display names throughout reviews', async ({ page }) => {
  const number = 10000 + Date.now() % 10000;
  const review = await api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await checkGitHubNames(page, review.id, number);
});

test('shows the GitHub account display name in settings', async ({ page }) => {
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const data = await response.json() as AppState;
    data.copilot = {
      installed: true, path: null, version: '1.0', signedIn: true,
      account: 'profile-author', host: 'h.example', questions: true, error: null,
    };
    await route.fulfill({ response, json: data });
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Agentic Backend' })).toContainText('Example Alice · h.example'); // two-word names read as "Surname Given" and swap (2eeb06b)
  await expect(page.getByRole('region', { name: 'Agentic Backend' })).not.toContainText('alice@example.com');
});

test('switching sections keeps the workspace and review state without reloading the diff or threads', async ({ page }) => {
  fs.writeFileSync(headFile, OLD);
  const number = 10000 + Date.now() % 10000;
  const review = await api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  let diffLoads = 0;
  let threadLoads = 0;
  let freshnessLoads = 0;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === `/api/reviews/${review.id}/diff`) diffLoads++;
    if (url.pathname === `/api/reviews/${review.id}/threads`) threadLoads++;
    if (url.pathname === `/api/reviews/${review.id}/freshness`) freshnessLoads++;
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const workspacePage = page.getByRole('region', { name: 'Workspace' });
  await expect(workspacePage).toBeVisible();
  await workspacePage.evaluate((element) => { element.setAttribute('data-navigation-test', 'retained'); });
  const sections = page.getByRole('navigation', { name: 'Sections' });
  await sections.getByRole('button', { name: /PR Reviews/ }).click();
  await page.locator('.hl-git-card', { hasText: `widgets #${number}` }).click();
  await expect(section(page, 'Threads on GitHub').getByText('Renamed in the next commit')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Changed file:/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Submit', exact: true }).click();
  await page.getByLabel('Summary', { exact: true }).fill('Unsent review summary');
  const initialDiffLoads = diffLoads;
  const initialThreadLoads = threadLoads;

  await sections.getByRole('button', { name: 'Workspace' }).click();
  await expect(workspacePage).toHaveAttribute('data-navigation-test', 'retained');
  await sections.getByRole('button', { name: /PR Reviews/ }).click();
  await expect(page.getByLabel('Summary', { exact: true })).toHaveValue('Unsent review summary');
  await expect(page.getByRole('heading', { name: `acme/widgets#${number}` })).toBeVisible();
  expect(diffLoads).toBe(initialDiffLoads);
  expect(threadLoads).toBe(initialThreadLoads);
  await sections.getByRole('button', { name: 'Workspace' }).click();
  const hiddenFreshnessLoads = freshnessLoads;
  await page.waitForTimeout(16_000);
  expect(freshnessLoads).toBe(hiddenFreshnessLoads);
  await sections.getByRole('button', { name: /PR Reviews/ }).click();
  await expect.poll(() => freshnessLoads).toBeGreaterThan(hiddenFreshnessLoads);
  await expect.poll(() => threadLoads).toBeGreaterThan(initialThreadLoads);
  await expect(page.getByLabel('Summary', { exact: true })).toHaveValue('Unsent review summary');
});

test('adds remote pull requests by link or by repository search', async ({ page }) => {
  await page.route('**/api/repos?*', (route) => route.fulfill({ json: { repos: [{ host: 'h.example', repo: 'acme/widgets' }], note: null } }));
  await page.route('**/api/review-pull-requests?*', (route) => route.fulfill({ json: [{ number: 5, title: 'Widgets', url: 'https://h.example/acme/widgets/pull/5', state: 'OPEN', draft: false }] }));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR Reviews/ }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Scope', { exact: true })).toHaveCount(0);
  const number = 10000 + Date.now() % 10000;
  await page.getByLabel('Pull request link').fill(`https://h.example/acme/widgets/pull/${number}`);
  await page.getByRole('button', { name: 'Add', exact: true }).last().click();
  await expect(page.getByRole('heading', { name: `acme/widgets#${number}` })).toBeVisible();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Browse repositories' }).click();
  await page.getByRole('button', { name: /Repository: Search repositories/ }).click();
  await page.getByRole('combobox', { name: 'Filter repository' }).fill('widgets');
  await page.getByRole('option', { name: /acme\/widgets/ }).click();
  await page.getByRole('button', { name: /Pull request: Choose a pull request/ }).click();
  await page.getByRole('option', { name: /#5 Widgets/ }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).last().click();
  await expect(page.getByRole('heading', { name: 'acme/widgets#5' })).toBeVisible();
});

test('the Reviews page stops a run, keeps its history, confirms new commits, and tracks posted comments and threads', async ({ page }) => {
  test.setTimeout(180_000);
  fs.writeFileSync(headFile, OLD);
  // A fresh pull request number per attempt, so a retry does not collide with the first one.
  const number = 100 + (Date.now() % 9000);
  const review = await api<{ id: string; scopeId: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  await prepareRepo(review.scopeId);
  await api('POST', `/api/reviews/${review.id}/drafts`, { path: 'src/a.ts', line: 2, body: 'Rename b to something clearer' });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR Reviews/ }).click();
  await page.locator('.hl-git-card', { hasText: `widgets #${number}` }).click();
  await expect(page.getByRole('heading', { name: `acme/widgets#${number}` })).toBeVisible();

  // 5.10: start a review, stop it, and find it in the history.
  await startReview(page);
  const stop = page.getByRole('button', { name: 'Stop', exact: true }).first();
  await expect(stop).toBeVisible({ timeout: 30_000 });
  await stop.click();
  await page.getByRole('tab', { name: 'History' }).click();
  const history = section(page, 'Run history');
  await expect(history.locator('[data-state="stopped"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(history.getByRole('button', { name: 'Discard this run' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'AI code review', exact: true })).toBeEnabled();

  // 5.11: the head moved since the draft was written: submitting asks first, then posts.
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.accept();
  });
  await page.getByRole('tab', { name: 'Submit', exact: true }).click();
  await expect(section(page, 'Draft comments').getByText('src/a.ts:2')).toBeVisible();
  fs.writeFileSync(headFile, NEW);
  // The page polls the pull request every 15 seconds: it notices the push and marks the draft whose lines the push edited.
  await expect(page.locator('.hl-fresh[data-fresh="moved"]')).toBeVisible({ timeout: 40_000 });
  await expect(page.locator('[data-draft][data-fresh="invalidated"]')).toHaveCount(1);
  // The warning sits on the AI code review button; the freshness row keeps only the quiet status.
  const recheck = page.locator('.hl-review-steps').getByRole('button', { name: 'Re-review affected (1)', exact: true });
  await expect(recheck).toBeVisible();
  await expect(recheck).toHaveAttribute('data-tone', 'warn');
  const fresh = page.locator('.hl-fresh');
  await expect(fresh).not.toContainText('Updated');
  await expect(fresh).not.toContainText('affected');
  await recheck.click();
  const setup = page.getByRole('dialog', { name: 'AI code review' });
  await expect(setup.getByRole('radio', { name: /Re-review affected \(1\)/ })).toBeChecked();
  await setup.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Submit review' }).click();
  await page.getByRole('tab', { name: 'History' }).click();
  const posted = section(page, 'Posted comments');
  await expect(posted.locator('[data-posted]')).toHaveCount(1, { timeout: 20_000 });
  expect(dialogs[0]).toMatch(/new commits since a draft was written \(aaaaaaa → bbbbbbb\)/);
  expect(dialogs[1]).toMatch(/Submit 1 line comment/);
  await expect(posted.getByRole('button', { name: 'Open on GitHub' })).toBeVisible();
  await expect(posted.getByRole('button', { name: 'Open the review on GitHub' })).toBeVisible();

  // 5.12: mark the posted comment by hand.
  await choose(page, posted, 'Addressed status', 'Addressed');
  await expect(posted.getByText('Addressed (by you)')).toBeVisible();

  // ...and the threads on GitHub: outdated by a later commit, with the author's reply.
  const threads = section(page, 'Threads on GitHub');
  await page.getByRole('tab', { name: 'Comments', exact: true }).click();
  await page.getByRole('button', { name: /Reload the threads/ }).click();
  const thread = threads.locator('[data-thread="950"]');
  await expect(thread).toBeVisible();
  // A thread folds to one row; opening it shows its replies and its status.
  if (await thread.getByRole('button', { name: /^Thread status:/ }).count() === 0) await thread.getByRole('button').first().click();
  await expect(thread.getByText('outdated')).toBeVisible();
  await expect(thread.getByText(/Renamed in the next commit/)).toBeVisible();
  await choose(page, thread, 'Thread status', 'Partly addressed');
  await expect(thread.getByText('Partly addressed (by you)')).toBeVisible();
});

test('the diff can take the full width: the review panel and the reviews list close and reopen', async ({ page }) => {
  fs.writeFileSync(headFile, OLD);
  const number = 10000 + Date.now() % 10000;
  await api('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR Reviews/ }).click();
  await page.locator('.hl-git-card', { hasText: `widgets #${number}` }).click();
  const diff = page.getByLabel(/^Diff of /);
  await expect(diff).toBeVisible();
  const narrow = (await diff.boundingBox())!.width;

  // Clicking the open panel's tab closes it; hiding the list gives the diff the rest.
  await page.getByRole('tab', { name: 'Comments', exact: true }).click();
  await expect(section(page, 'Threads on GitHub')).toBeHidden();
  await page.getByRole('button', { name: 'Collapse the reviews list' }).first().click();
  await expect.poll(async () => (await diff.boundingBox())!.width).toBeGreaterThan(narrow + 300);

  // A line number in the diff opens a comment form right under that line, and the comment lands in the pending review.
  await diff.getByTitle('Comment on line 2', { exact: true }).click();
  const inline = page.getByRole('form', { name: 'New comment on line 2' });
  await inline.getByRole('textbox').fill('Inline note');
  await inline.getByRole('button', { name: 'Add to review' }).click();
  await expect(inline).toBeHidden();
  await expect(page.locator('[data-pending-count="1"]')).toBeVisible();
  await expect(diff.locator('[data-inline-draft]', { hasText: 'Inline note' })).toBeVisible();
  await page.getByRole('button', { name: 'Expand the reviews list' }).click();
  await expect(page.locator('.hl-git-card', { hasText: `widgets #${number}` })).toBeVisible();
});

test('Post sends one drafted comment to GitHub after one confirmation', async ({ page }) => {
  test.setTimeout(120_000);
  fs.writeFileSync(headFile, OLD);
  const number = 100 + (Date.now() % 9000);
  const review = await api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  await api('POST', `/api/reviews/${review.id}/drafts`, { path: 'src/a.ts', line: 2, body: 'Rename b to something clearer' });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR Reviews/ }).click();
  await page.locator('.hl-git-card', { hasText: `widgets #${number}` }).click();
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.accept();
  });
  const drafts = section(page, 'Draft comments');
  await page.getByRole('tab', { name: 'Submit', exact: true }).click();
  await drafts.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(drafts.locator('[data-draft]')).toHaveCount(0);
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(section(page, 'Posted comments').locator('[data-posted]')).toHaveCount(1, { timeout: 20_000 });
  expect(dialogs).toHaveLength(1);
  expect(dialogs[0]).toMatch(/Post this comment on src\/a\.ts:2 to GitHub now, as you\?/);
  await expect(section(page, 'Posted comments').getByRole('button', { name: 'Open on GitHub' })).toBeVisible();
});

test('comments load automatically with full context, and editable drafts save privately to GitHub', async ({ page }) => {
  fs.writeFileSync(headFile, OLD);
  const number = 100 + (Date.now() % 9000);
  const review = await api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR Reviews/ }).click();
  await page.locator('.hl-git-card', { hasText: `widgets #${number}` }).click();
  await expect(section(page, 'Pull request state').getByTitle('Approved')).toContainText('reviewer');
  await expect(section(page, 'Threads on GitHub').getByText('Renamed in the next commit')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Changed file:/ })).toBeVisible();
  // Other people's threads show inline in the diff, collapsed until opened.
  const inlineThread = page.locator('[data-inline-thread]').first();
  await expect(inlineThread).toBeVisible();
  await inlineThread.getByRole('button').first().click();
  await expect(inlineThread.getByRole('button', { name: /Discuss this thread|Open on GitHub/ }).first()).toBeVisible();
  await page.setViewportSize({ width: 980, height: 760 });
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.hl-review-main, .hl-review-work, .hl-review-work > .hl-scroll')]
      .every((element) => element.scrollWidth <= element.clientWidth + 1))).toBe(true);
  await page.getByRole('tab', { name: 'Submit', exact: true }).click();
  await page.getByText('Comment on a line outside the diff', { exact: true }).click();
  await page.getByLabel('New-file line').fill('2');
  await page.getByLabel('Comment text').fill('Please name this value after its purpose.');
  await page.getByRole('button', { name: 'Add local draft' }).click();
  const drafts = section(page, 'Draft comments');
  await expect(drafts.locator('[data-draft]')).toHaveCount(1);
  await page.getByLabel('Summary', { exact: true }).fill('Review in progress');
  await page.getByRole('button', { name: 'Save draft to GitHub' }).click();
  await expect(page.getByRole('button', { name: 'Open pending review' })).toBeVisible();
  await expect(drafts.getByText('Saved on GitHub', { exact: true })).toBeVisible();
  await drafts.getByRole('button', { name: 'Edit', exact: true }).click();
  await drafts.getByLabel('Comment', { exact: true }).fill('Please use a clear domain name.');
  await drafts.getByRole('button', { name: 'Save locally' }).click();
  await page.getByRole('button', { name: 'Save draft to GitHub' }).click();
  await expect(drafts.getByText('Saved on GitHub', { exact: true })).toBeVisible();
  const saved = await api<Array<{ ghBody: string }>>('GET', `/api/reviews/${review.id}/drafts`);
  expect(saved[0].ghBody).toBe('Please use a clear domain name.');
  const reviews = await api<Array<{ id: string; submissions: unknown[] }>>('GET', '/api/reviews');
  expect(reviews.find((item) => item.id === review.id)?.submissions).toHaveLength(0);
});
