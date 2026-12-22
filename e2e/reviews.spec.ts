import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import type { AppState, Finding, Review, ReviewRun } from '@howlness/protocol';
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

async function prepareRepo(scopeId: string): Promise<string> {
  const state = await api<{ scopes: Array<{ id: string; path: string }> }>('GET', '/api/state');
  const repo = state.scopes.find((scope) => scope.id === scopeId)!;
  fs.mkdirSync(repo.path, { recursive: true });
  if (!fs.existsSync(path.join(repo.path, '.git'))) execFileSync('git', ['init', '-q', repo.path]);
  return repo.path;
}

const sections = (page: Page) => page.getByRole('navigation', { name: 'Sections' });
const panel = (page: Page) => page.getByRole('region', { name: 'Review', exact: true });
const card = (page: Page, key: string) => page.locator(`[data-card="${key}"]`);

async function openReview(page: Page, id: string): Promise<void> {
  await sections(page).getByRole('button', { name: /PR Reviews/ }).click();
  await page.locator(`[data-review="${id}"] .rv-row-main`).click();
  await expect(page.locator('[data-file="src/a.ts"]')).toBeVisible();
}

test('shows clean GitHub display names throughout reviews', async ({ page }) => {
  const number = 10000 + Date.now() % 10000;
  const review = await api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await checkGitHubNames(page, review.id);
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
  const loads = { diff: 0, threads: 0, freshness: 0 };
  page.on('request', (request) => {
    const name = new URL(request.url()).pathname.split(`/api/reviews/${review.id}/`)[1];
    if (name && name in loads) loads[name as keyof typeof loads] += 1;
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const workspacePage = page.getByRole('region', { name: 'Workspace' });
  await expect(workspacePage).toBeVisible();
  await workspacePage.evaluate((element) => { element.setAttribute('data-navigation-test', 'retained'); });
  await openReview(page, review.id);
  await expect(page.locator('[data-thread="950"]')).toBeVisible();
  await page.getByRole('button', { name: /^Finish review/ }).click();
  await page.getByLabel('Review summary').fill('Unsent review summary');
  await page.keyboard.press('Escape');
  const before = { ...loads };

  await sections(page).getByRole('button', { name: 'Workspace' }).click();
  await expect(workspacePage).toHaveAttribute('data-navigation-test', 'retained');
  await sections(page).getByRole('button', { name: /PR Reviews/ }).click();
  await expect(page.locator('[data-thread="950"]')).toBeVisible();
  expect(loads.diff).toBe(before.diff);
  expect(loads.threads).toBe(before.threads);
  await sections(page).getByRole('button', { name: 'Workspace' }).click();
  const hidden = loads.freshness;
  await page.waitForTimeout(16_000);
  expect(loads.freshness).toBe(hidden);
  await sections(page).getByRole('button', { name: /PR Reviews/ }).click();
  await expect.poll(() => loads.freshness).toBeGreaterThan(hidden);
  await page.getByRole('button', { name: /^Finish review/ }).click();
  await expect(page.getByLabel('Review summary')).toHaveValue('Unsent review summary');
});

test('adds pull requests by link, from a repository, and from the ones that wait for the user', async ({ page }) => {
  await page.route('**/api/repos?*', (route) => route.fulfill({ json: { repos: [{ host: 'h.example', repo: 'acme/widgets' }], note: null } }));
  await page.route('**/api/review-pull-requests?*', (route) => route.fulfill({ json: [{ number: 5, title: 'Widgets', url: 'https://h.example/acme/widgets/pull/5', state: 'OPEN', draft: false }] }));
  const waiting = 30000 + Date.now() % 10000;
  await page.route('**/api/reviews/suggested*', (route) => route.fulfill({ json: { items: [{ host: 'h.example', repo: 'acme/widgets', number: waiting, title: 'Needs `your` eyes', url: `https://h.example/acme/widgets/pull/${waiting}`, author: 'author', draft: false, updatedAt: '', reason: 'requested' }], notes: [] } }));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await sections(page).getByRole('button', { name: /PR Reviews/ }).click();
  const form = page.getByRole('form', { name: 'Add a pull request' });
  const open = async () => { if (!await form.isVisible()) await page.getByRole('button', { name: 'Add a pull request', exact: true }).click(); };
  const shows = (number: number) => expect(page.getByRole('button', { name: `acme/widgets #${number}`, exact: true })).toBeVisible();
  const number = 10000 + Date.now() % 10000;
  await open();
  await form.getByLabel('Pull request link or Jira key').fill(`https://h.example/acme/widgets/pull/${number}`);
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await shows(number);
  await open();
  await form.getByRole('button', { name: 'Needs your eyes' }).click();
  await shows(waiting);
  await open();
  await form.getByRole('button', { name: 'Browse a repository' }).click();
  await form.getByRole('button', { name: /^Repository/ }).click();
  await page.getByRole('option', { name: /acme\/widgets/ }).click();
  await form.getByRole('button', { name: /Widgets.*#5/ }).click();
  await shows(5);
});

test('a review can be stopped, new commits are noticed, and the review is submitted from one place', async ({ page }) => {
  test.setTimeout(180_000);
  fs.writeFileSync(headFile, OLD);
  // A fresh pull request number per attempt, so a retry does not collide with the first one.
  const number = 100 + (Date.now() % 9000);
  const review = await api<{ id: string; scopeId: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  await prepareRepo(review.scopeId);
  await api('POST', `/api/reviews/${review.id}/drafts`, { path: 'src/a.ts', line: 2, body: 'Rename b to something clearer' });
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openReview(page, review.id);

  // One click starts a review with what was used last; it says it is running and can be stopped.
  await page.getByRole('button', { name: 'Review with AI', exact: true }).click();
  const running = page.getByRole('status').filter({ hasText: 'AI is reviewing this pull request' });
  await expect(running).toBeVisible({ timeout: 30_000 });
  await running.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(panel(page).getByText('This AI review did not finish.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Review again', exact: true })).toBeEnabled();

  // The page polls every 15 seconds: a push that edited the comment's lines asks before submitting.
  fs.writeFileSync(headFile, NEW);
  await page.getByRole('button', { name: 'Finish review (1)' }).click();
  const finish = page.getByRole('dialog', { name: 'Finish your review' });
  const submit = finish.getByRole('button', { name: 'Submit review' });
  const anyway = finish.getByRole('checkbox', { name: /New commits changed the file/ });
  await expect(anyway).toBeVisible({ timeout: 40_000 });
  await expect(submit).toBeDisabled();
  await anyway.check();
  await submit.click();
  await expect(finish).toBeHidden({ timeout: 20_000 });
  await expect(page.locator(`[data-review="${review.id}"]`)).toContainText('You commented');
  await panel(page).getByRole('tab', { name: /Comments/ }).click();
  await expect(panel(page).getByRole('button', { name: /You commented/ })).toBeVisible();

  // The conversation on GitHub sits under its line, with the author's answer; it can be marked by hand.
  const thread = page.locator('[data-thread="950"]');
  if (await thread.getByRole('button', { name: 'Unfold this conversation' }).count()) await thread.getByRole('button', { name: 'Unfold this conversation' }).click();
  await expect(thread.getByText('Renamed in the next commit')).toBeVisible();
  await thread.getByRole('button', { name: 'More for this conversation' }).click();
  await page.getByRole('menuitem', { name: 'Mark as addressed' }).click();
  await expect(thread.getByText('Addressed', { exact: true })).toBeVisible();
  await thread.getByRole('button', { name: 'More for this conversation' }).click();
  await expect(page.getByRole('menuitem', { name: /^Mark as/ })).toHaveText(['Mark as not addressed']);
  await page.screenshot({ path: `${process.env.SHOTS ?? test.info().outputDir}/marks.png` });
  await page.keyboard.press('Escape');
});

test('findings are added, reworded, dismissed and undone where they are read', async ({ page }) => {
  fs.writeFileSync(headFile, OLD);
  const number = 100 + (Date.now() % 9000);
  const review = await api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  const findings: Finding[] = [
    { id: 'M1', severity: 'major', file: 'src/a.ts', line: 2, title: 'b changes without a reason', problem: 'Nothing says why b is 3 now.', fix: 'Say why.' },
    { id: 'N1', severity: 'nit', file: 'src/a.ts', line: 1, title: 'a is a poor name', problem: 'a says nothing.', fix: 'Rename it.' },
  ];
  await page.route(/\/api\/reviews$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const list = await response.json() as Review[];
    for (const item of list) if (item.id === review.id) {
      item.runs = [{ id: 'run-e2e', state: 'done', kind: 'single', createdAt: new Date().toISOString(), headSha: OLD, sessionIds: [], verdict: 'REQUEST_CHANGES', summary: 'Changes one constant.', findings } as unknown as ReviewRun];
    }
    return route.fulfill({ response, json: list });
  });
  await page.route(`**/api/reviews/${review.id}/runs/run-e2e/findings`, (route) => route.fulfill({ json: findings }));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openReview(page, review.id);
  await expect(page.getByRole('region', { name: 'AI summary' })).toContainText('Changes one constant.');
  await expect(panel(page).getByText('2 to check')).toBeVisible();

  const major = card(page, 'f:M1');
  await major.getByRole('button', { name: 'Edit', exact: true }).click();
  await major.getByLabel('Comment for the author').fill('Why does b change here?');
  await major.getByRole('button', { name: 'Add to review' }).click();
  await expect(major).toHaveAttribute('data-standing', 'added');
  await expect(major).toContainText('In your review, reworded');
  await expect(page.getByRole('button', { name: 'Finish review (1)' })).toBeVisible();
  const drafts = await api<Array<{ body: string; findingId?: string }>>('GET', `/api/reviews/${review.id}/drafts`);
  expect(drafts).toMatchObject([{ body: 'Why does b change here?', findingId: 'M1' }]);

  await major.getByRole('button', { name: 'Undo' }).click();
  await expect(major).toHaveAttribute('data-standing', 'open');
  await expect(page.getByRole('button', { name: 'Finish review', exact: true })).toBeVisible();
});

test('the diff can take the full width, and a line number opens a comment box', async ({ page }) => {
  fs.writeFileSync(headFile, OLD);
  const number = 10000 + Date.now() % 10000;
  const review = await api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openReview(page, review.id);
  const diff = page.getByRole('region', { name: 'Changes', exact: true });
  const narrow = (await diff.boundingBox())!.width;
  await panel(page).getByRole('button', { name: 'Collapse the review panel' }).click();
  await page.getByRole('button', { name: 'Collapse the reviews panel' }).first().click();
  await expect.poll(async () => (await diff.boundingBox())!.width).toBeGreaterThan(narrow + 300);

  await diff.getByRole('button', { name: 'Comment on line 2', exact: true }).click();
  await diff.getByLabel('New comment').fill('Inline note');
  await diff.getByRole('button', { name: 'Add to review' }).click();
  await expect(diff.getByLabel('New comment')).toHaveCount(0);
  await expect(diff.getByRole('article', { name: 'Your comment' })).toContainText('Inline note');
  await expect(page.locator('[data-pending-count="1"]')).toBeVisible();
  await page.getByRole('button', { name: 'Expand the reviews panel' }).click();
  await expect(page.locator(`[data-review="${review.id}"]`)).toContainText('Not submitted yet');
});

test('comments load by themselves, and what the user writes is saved privately to GitHub in the background', async ({ page }) => {
  fs.writeFileSync(headFile, OLD);
  const number = 100 + (Date.now() % 9000);
  const review = await api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openReview(page, review.id);
  await expect(page.getByRole('group', { name: 'Pull request facts' })).toContainText('1 approved');
  await page.setViewportSize({ width: 900, height: 760 });
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.rv-main, .rv-work, .rv-scroll')]
      .every((element) => element.scrollWidth <= element.clientWidth + 1))).toBe(true);

  await page.getByRole('button', { name: 'Comment on line 2', exact: true }).click();
  await page.getByLabel('New comment').fill('Please name this value after its purpose.');
  await page.getByRole('button', { name: 'Add to review' }).click();
  const drafts = () => api<Array<{ ghId?: number; ghBody?: string }>>('GET', `/api/reviews/${review.id}/drafts`);
  await expect.poll(async () => (await drafts())[0]?.ghBody).toBe('Please name this value after its purpose.');
  const mine = page.getByRole('article', { name: 'Your comment' });
  await mine.getByRole('button', { name: 'Edit', exact: true }).click();
  await mine.getByLabel('Your comment').fill('Please use a clear domain name.');
  await mine.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await drafts())[0]?.ghBody).toBe('Please use a clear domain name.');
  const reviews = await api<Array<{ id: string; submissions: unknown[] }>>('GET', '/api/reviews');
  expect(reviews.find((item) => item.id === review.id)?.submissions).toHaveLength(0);
});

test('the discussion opens beside the diff, and is the same session in the Workspace tab', async ({ page }) => {
  test.setTimeout(150_000);
  const number = 100 + (Date.now() % 9000);
  const review = await api<{ id: string; scopeId: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  // The AI reads the pull request's head from a copy of the repository, so its commit has to exist at the remote.
  const repo = await prepareRepo(review.scopeId);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { encoding: 'utf8' }).trim();
  git('commit', '-q', '--allow-empty', '-m', 'Head of the pull request');
  if (!git('remote')) git('remote', 'add', 'origin', repo);
  fs.writeFileSync(headFile, git('rev-parse', 'HEAD'));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openReview(page, review.id);
  await panel(page).getByRole('tab', { name: /Chat/ }).click();
  await panel(page).getByRole('button', { name: 'What could this break?' }).click();
  await expect(panel(page).getByRole('textbox', { name: /Message/ })).toBeVisible({ timeout: 40_000 });
  await expect(panel(page).locator('.ws-chat')).toContainText('What could this break?');
  await panel(page).getByRole('button', { name: 'Open this session in the Workspace tab' }).click();
  const workspacePage = page.getByRole('region', { name: 'Workspace' });
  await expect(workspacePage).toBeVisible();
  await expect(workspacePage).toContainText('What could this break?');
  const pull = workspacePage.locator('.hz-pull', { hasText: `#${number} ` });
  await expect(pull.locator('.hz-sess')).toHaveCount(1);
  await pull.locator('.hz-pull-head').click();
  await expect(page.locator('[data-file="src/a.ts"]')).toBeVisible();
});

test('text selected in the files is quoted into the review chat', async ({ page }) => {
  test.setTimeout(150_000);
  const number = 100 + (Date.now() % 9000);
  const review = await api<{ id: string; scopeId: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  const repo = await prepareRepo(review.scopeId);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { encoding: 'utf8' }).trim();
  git('commit', '-q', '--allow-empty', '-m', 'Head of the pull request');
  if (!git('remote')) git('remote', 'add', 'origin', repo);
  fs.writeFileSync(headFile, git('rev-parse', 'HEAD'));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openReview(page, review.id);
  const diff = page.getByRole('region', { name: 'Changes', exact: true });
  const quoteButton = page.getByRole('button', { name: 'Quote selection' });
  // Drags over the code, from the start of line 1 to the end of line 2, as a reader does.
  const select = async () => {
    const from = (await diff.locator('.rv-line[data-line="1"] .rv-text').boundingBox())!;
    const to = (await diff.locator('.rv-line[data-line="2"]:not(.del) .rv-text').boundingBox())!;
    await page.mouse.move(from.x + 1, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width - 1, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
  };
  const chatTab = panel(page).getByRole('tab', { name: /Chat/ });

  // Before there is a conversation, with the panel closed: it opens on Chat, the quote waiting for the first question.
  await panel(page).getByRole('button', { name: 'Collapse the review panel' }).click();
  await select();
  await page.screenshot({ path: `${process.env.SHOTS ?? test.info().outputDir}/selected.png` });
  await quoteButton.click();
  await expect(chatTab).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page).locator('.rv-quote')).toContainText('src/a.ts:1-2 @ ');
  await expect(panel(page).getByRole('textbox', { name: 'Ask about this pull request' })).toBeFocused();
  await expect(quoteButton).toHaveCount(0);
  await page.screenshot({ path: `${process.env.SHOTS ?? test.info().outputDir}/asking.png` });

  // With a conversation open, from another tab: the quote lands in its message box.
  await panel(page).getByRole('button', { name: 'Remove this quote' }).click();
  await panel(page).getByRole('textbox', { name: 'Ask about this pull request' }).fill('What could this break?');
  await panel(page).getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(panel(page).getByRole('textbox', { name: /Message/ })).toBeVisible({ timeout: 40_000 });
  await panel(page).getByRole('tab', { name: /Findings/ }).click();
  await select();
  await quoteButton.click();
  await expect(chatTab).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page).locator('.hl-quotes')).toContainText('src/a.ts:1-2');
  await expect(panel(page).getByRole('textbox', { name: /Message/ })).toBeFocused();
  await page.screenshot({ path: `${process.env.SHOTS ?? test.info().outputDir}/chatting.png` });

  // Escape clears the selection and its button.
  await select();
  await expect(quoteButton).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(quoteButton).toHaveCount(0);
});

test('a listed pull request shows its files, and keeps them only beside one of the same Jira issue', async ({ page }) => {
  fs.writeFileSync(headFile, OLD);
  const base = 40000 + Date.now() % 10000;
  const add = (number: number) => api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  const [first, second, other] = [await add(base), await add(base + 1), await add(base + 2)];
  await page.route(/\/api\/reviews$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const list = await response.json() as Review[];
    for (const item of list) if (item.id === first.id || item.id === second.id) item.jiraKeys = ['ABC-7'];
    return route.fulfill({ response, json: list });
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openReview(page, first.id);
  const files = (number: number) => page.getByRole('region', { name: `Changed files of acme/widgets #${number}` });
  await expect(files(base)).toBeVisible();

  await page.locator(`[data-review="${second.id}"] .rv-row-main`).click();
  await expect(files(base + 1)).toBeVisible();
  await expect(files(base)).toBeVisible();
  await page.screenshot({ path: `${process.env.SHOTS ?? test.info().outputDir}/same-issue.png` });

  // A file of the other one goes back to it.
  await files(base).getByRole('button', { name: /a\.ts/ }).click();
  await expect(page.locator(`[data-review="${first.id}"] .rv-row-main`)).toHaveAttribute('aria-current', 'true');

  await page.locator(`[data-review="${other.id}"] .rv-row-main`).click();
  await expect(files(base + 2)).toBeVisible();
  await expect(files(base)).toHaveCount(0);
  await expect(files(base + 1)).toHaveCount(0);

  await page.getByRole('button', { name: 'Comment on line 2', exact: true }).hover();
  await page.screenshot({ path: `${process.env.SHOTS ?? test.info().outputDir}/line-number.png` });
});

test('the agent selector lists names, and says what an agent does only on hover', async ({ page }) => {
  fs.writeFileSync(headFile, OLD);
  const review = await api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${50000 + Date.now() % 10000}` });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openReview(page, review.id);
  await page.getByRole('button', { name: 'AI review options' }).click();
  await page.getByRole('button', { name: /^Agent:/ }).click();
  const options = page.getByRole('listbox', { name: 'Agent' }).getByRole('option');
  await expect(options.first()).toBeVisible();
  await expect(page.locator('.hl-select-option-hint')).toHaveCount(0);
  const described = page.locator('.hl-select-option[data-tip]').first();
  await described.hover();
  await expect(page.getByRole('tooltip')).toContainText((await described.getAttribute('data-tip'))!.split('\n')[1]!.slice(0, 40));
  await page.screenshot({ path: `${process.env.SHOTS ?? test.info().outputDir}/agents.png` });
});

test('selecting code over several lines comments on all of them from the line number', async ({ page }) => {
  fs.writeFileSync(headFile, OLD);
  const number = 10000 + Date.now() % 10000;
  const review = await api<{ id: string }>('POST', '/api/reviews', { url: `https://h.example/acme/widgets/pull/${number}` });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openReview(page, review.id);
  await expect(page.locator('[data-thread="950"]')).toBeVisible();
  const file = page.locator('[data-file="src/a.ts"]');
  const first = (await file.locator('.rv-line[data-line="1"] .rv-text').boundingBox())!;
  const last = (await file.locator('.rv-line[data-line="2"] .rv-text').boundingBox())!;
  await page.mouse.move(first.x + 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.x + 60, last.y + last.height / 2, { steps: 8 });
  await page.mouse.up();

  const button = file.getByRole('button', { name: 'Comment on lines 1–2', exact: true });
  await expect(button).toBeVisible();
  await button.hover();
  await page.screenshot({ path: `${process.env.SHOTS ?? test.info().outputDir}/range.png` });
  await page.setViewportSize({ width: 900, height: 700 });
  await expect(button).toBeVisible();
  await page.screenshot({ path: `${process.env.SHOTS ?? test.info().outputDir}/range-narrow.png` });
  await button.click();
  await expect(file.getByText('Comment on lines 1–2')).toBeVisible();
  await file.getByLabel('New comment').fill('About both lines');
  await file.getByRole('button', { name: 'Add to review' }).click();
  await expect.poll(() => api<unknown[]>('GET', `/api/reviews/${review.id}/drafts`)).toMatchObject([{ line: 2, startLine: 1 }]);
});
