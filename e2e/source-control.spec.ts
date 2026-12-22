import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { ChangeRepos, ChangeReposPayload, PrCommentItem, PrComments, ScopeGitRepo } from '../packages/protocol/src/index';

const token = 'e2e-token';
const engine = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const item = (n: number, over: Partial<PrCommentItem> = {}): PrCommentItem => ({
  id: `thread-${n}`, n, kind: 'thread', commentId: n, path: 'src/pricing/client.ts', line: 4,
  outdated: false, resolved: false, author: 'reviewer', authorName: 'Leandro Marcelino',
  bot: false, body: 'Please keep the request timeout explicit so slow responses do not block the pricing screen.',
  createdAt: '2026-12-15T10:00:00Z', url: null, handledBy: null,
  diffHunk: '@@ -1,4 +1,4 @@\n export function loadPrice() {\n-  return fetch(url);\n+  return fetch(url, { signal: AbortSignal.timeout(5000) });\n }',
  messages: [], ...over,
});

async function openSource(page: Page) {
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Source control', exact: true }).click();
  await page.getByRole('button', { name: /^Review comments/ }).click();
}

async function capture(page: Page, name: string) {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  if (process.env.HOWLNESS_UI_AUDIT) {
    const audit = fs.readFileSync(process.env.HOWLNESS_UI_AUDIT, 'utf8');
    await page.evaluate(() => { Object.assign(window, { __uiAudit: { root: '.scm-col' } }); });
    const report = await page.evaluate(audit);
    fs.writeFileSync(test.info().outputPath(`${name}-audit.json`), JSON.stringify(report, null, 2));
    await test.info().attach(`${name}-audit`, { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
  }
}

test('source control shows inline code, remembers folds, and explains AI actions', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/favicon/.test(message.location().url)) problems.push(message.text()); });
  const response = await fetch(`${engine}/api/scopes`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: process.env.E2E_WORKSPACE }),
  });
  expect(response.ok).toBeTruthy();
  const { id } = await response.json() as { id: string };
  await page.addInitScript(({ id, port, token }) => {
    localStorage.setItem('howlness.scope', id);
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { id, port: Number(process.env.E2E_ENGINE_PORT ?? 8796), token });
  const repo: ScopeGitRepo = {
    sessionId: null, path: process.env.E2E_WORKSPACE!, branch: 'feature/pricing-timeout', upstream: 'origin/feature/pricing-timeout',
    defaultBranch: 'main', ahead: 0, behind: 0, changed: 3, detached: false, unpublished: false,
    host: 'github.com', repo: 'example/pricing',
    pr: { number: 130, title: 'Keep pricing responsive', url: 'https://github.com/example/pricing/pull/130', state: 'OPEN', draft: false,
      hasOpenComments: true, checks: { passing: 3, failing: 1, pending: 0 }, approvers: [{ login: 'alex' }, { login: 'sam', name: 'Sam' }] },
  };
  const comments: PrComments = {
    pr: { ...repo.pr!, host: 'github.com', repo: 'example/pricing', author: 'developer' }, viewer: 'developer', complete: true,
    items: [
      item(1, { kind: 'general', path: null, diffHunk: '', author: 'wiz-code', bot: true,
        body: '## Wiz scan summary\n\n| Scanner | Findings |\n| --- | --- |\n| Vulnerabilities | None |\n| Configuration | One medium |\n\nPlease review the configuration before merging.' }),
      item(2),
      item(3, { path: '.github/workflows/production-pricing-service-deployment-validation.yml', outdated: true, diffHunk: '', body: 'Use the configured JAVA_HOME value for this build.' }),
    ],
  };
  let failRefresh = false;
  await page.route((url) => url.pathname === `/api/scopes/${id}/git`, (route) => route.fulfill({ json: { repos: [repo] } }));
  await page.route('**/git/comments?*', (route) => route.fulfill(failRefresh
    ? { status: 503, json: { error: 'Review service temporarily unavailable' } } : { json: comments }));
  await page.route('**/git/files?*', (route) => route.fulfill({ json: { files: [
    { path: 'src/pricing/client.ts', status: 'M', staged: false, untracked: false, added: 1, removed: 1 },
    { path: 'docs/pricing.md', status: 'A', staged: false, untracked: true, added: 4, removed: 0 },
    { path: 'legacy/pricing.xml', status: 'D', staged: false, untracked: false, added: 0, removed: 8 },
  ] } }));
  await page.goto('/');
  const source = page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Source control', exact: true });
  await expect(source).toHaveAccessibleDescription('Open review comments, Failing CI checks, Uncommitted changes');
  // The marks are quiet, aria-hidden glyphs beside the branch icon, and the app's own tooltip (data-tip) names each one.
  const commentsMark = source.locator('.scm-warning[data-tip="Open review comments"]');
  await expect(source.locator('.scm-warning')).toHaveCount(3);
  await expect(commentsMark).toHaveCount(1);
  await expect(commentsMark).toHaveAttribute('aria-hidden', 'true');
  await capture(page, 'source-alerts');
  await commentsMark.hover();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await expect(page.getByRole('tooltip')).toHaveText('Open review comments');
  await page.mouse.move(0, 0);
  await source.focus();
  await page.keyboard.press('Enter');
  const approvals = page.getByRole('group', { name: 'Approvals for PR #130' });
  await expect(approvals.getByText('2 approvals', { exact: true })).toBeVisible();
  await expect(approvals.getByRole('list', { name: 'Approved by' })).toContainText('@alex');
  await expect(approvals.getByRole('list', { name: 'Approved by' })).toContainText('Sam');
  await expect(page.locator('.ucs-item')).toHaveCount(3);
  const colors = await page.locator('.ucs-name').evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).color));
  expect(new Set(colors).size).toBe(3);
  await capture(page, 'changes');
  await page.getByRole('button', { name: /^Review comments/ }).click();
  const review = page.getByRole('region', { name: 'Review comments', exact: true });
  await expect(review.locator('.pr-code')).toHaveCount(1);
  await expect(review.locator('.hl-diff-add')).toContainText('AbortSignal.timeout');
  await expect(review.getByText(/No code diff provided/)).toBeVisible();
  await expect(review.getByRole('button', { name: 'Analyze with AI', exact: true })).toBeVisible();
  await expect(review.getByText(/No code changes or GitHub posts/)).toBeVisible();
  await expect(review.getByText(/The agent can change code/)).toBeVisible();

  await capture(page, 'review-wide');
  await page.evaluate(() => { document.documentElement.style.filter = 'blur(6px)'; });
  await page.screenshot({ path: test.info().outputPath('hierarchy.png') });
  await page.evaluate(() => { document.documentElement.style.filter = ''; });
  await page.locator('.hl-prc-ai').screenshot({ path: test.info().outputPath('actions-detail.png'), scale: 'css' });
  await review.getByRole('button', { name: 'Collapse comment #2', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(review.locator('.pr-code')).toHaveCount(0);
  await review.getByRole('button', { name: 'Refresh the review comments' }).click();
  await expect(review.getByRole('button', { name: 'Expand comment #2', exact: true })).toBeVisible();
  await page.reload();
  await openSource(page);
  await expect(review.getByRole('button', { name: 'Expand comment #2', exact: true })).toBeVisible();
  await review.getByRole('button', { name: 'Expand comment #2', exact: true }).click();
  await expect(review.locator('.pr-code')).toHaveCount(1);
  await review.getByRole('button', { name: 'Collapse all', exact: true }).click();
  await expect(review.locator('.hl-prc-body')).toHaveCount(0);
  await capture(page, 'review-collapsed');
  const second = review.locator('[data-comment="2"]');
  await second.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(second.getByRole('textbox', { name: 'Reply to comment #2' })).toBeVisible();
  await second.getByRole('button', { name: 'Cancel', exact: true }).click();
  await second.getByRole('button', { name: 'Collapse comment #2', exact: true }).click();
  await review.getByRole('button', { name: 'Expand all', exact: true }).click();
  await expect(review.locator('.hl-prc-body')).toHaveCount(3);
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(review.getByRole('button', { name: 'Fix with AI', exact: true })).toBeVisible();
  const overflow = await page.locator('.scm-col').evaluate((node) => node.scrollWidth - node.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await capture(page, 'review-narrow');
  await page.locator('.scm-col').evaluate((node) => { (node as HTMLElement).style.maxWidth = '400px'; });
  await capture(page, 'review-column');
  expect(await review.locator('.hl-prc-actions').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(1);
  await page.locator('.scm-col').evaluate((node) => { (node as HTMLElement).style.maxWidth = ''; });

  let analysis: unknown = null;
  await page.route('**/git/triage', (route) => {
    analysis = route.request().postDataJSON();
    return route.fulfill({ status: 503, json: { error: 'AI temporarily unavailable' } });
  });
  await review.getByRole('checkbox', { name: 'Pick comment #2', exact: true }).check();
  await expect(review.getByText(/1 selected comment ·/)).toBeVisible();
  await review.getByRole('button', { name: 'Analyze with AI', exact: true }).click();
  await expect(page.getByText('AI temporarily unavailable', { exact: true })).toBeVisible();
  expect(analysis).toEqual({ checkout: 'clone', ids: ['thread-2'] });
  await review.getByRole('button', { name: 'Prepare AI fix prompt', exact: true }).click();
  await expect(page.getByRole('textbox', { name: /Message|Prompt/ }).first()).toContainText(/PR #130|pull request #130/);
  await openSource(page);

  failRefresh = true;
  await review.getByRole('button', { name: 'Refresh the review comments' }).click();
  await expect(review.getByText(/Could not refresh/)).toBeVisible();
  await expect(review.locator('.pr-code')).toHaveCount(1);
  await capture(page, 'review-error');
  failRefresh = false;
  comments.items = [];
  await review.getByRole('button', { name: 'Refresh the review comments' }).click();
  await expect(review.getByText('No open review comments.')).toBeVisible();
  await expect(review.locator('.hl-prc-ai')).toHaveCount(0);
  await capture(page, 'review-empty');
  expect(problems.filter((problem) => !/503/.test(problem))).toEqual([]);
});

test('source control combines warnings across checkouts and updates them on refresh', async ({ page }) => {
  const response = await fetch(`${engine}/api/scopes`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: process.env.E2E_WORKSPACE }),
  });
  expect(response.ok).toBeTruthy();
  const { id } = await response.json() as { id: string };
  await page.addInitScript(({ id, port, token }) => {
    localStorage.setItem('howlness.scope', id);
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { id, port: Number(process.env.E2E_ENGINE_PORT ?? 8796), token });
  const first: ScopeGitRepo = {
    sessionId: null, path: process.env.E2E_WORKSPACE!, branch: 'feature/pricing', upstream: 'origin/feature/pricing',
    defaultBranch: 'main', ahead: 1, behind: 0, changed: 1, detached: false, unpublished: false,
    host: 'github.com', repo: 'example/pricing',
    pr: { number: 130, title: 'Pricing updates', url: 'https://github.com/example/pricing/pull/130', state: 'OPEN', draft: false,
      hasOpenComments: true, checks: { passing: 1, failing: 1, pending: 0 }, approvers: [] },
  };
  const second: ScopeGitRepo = {
    ...first, sessionId: 'worktree', branch: 'feature/report', repo: 'example/reports',
    pr: { ...first.pr!, number: 78, url: 'https://github.com/example/reports/pull/78', approvers: [{ login: 'jules' }] },
  };
  let needsAttention = true;
  await page.route((url) => url.pathname === `/api/scopes/${id}/git`, (route) => route.fulfill({
    json: { repos: [first, second].map((repo) => needsAttention ? repo : {
      ...repo, ahead: 0, changed: 0, pr: { ...repo.pr!, hasOpenComments: false, checks: { passing: 2, failing: 0, pending: 0 } },
    }) },
  }));
  await page.route('**/git/comments?*', (route) => {
    const repo = new URL(route.request().url()).searchParams.get('checkout') === 'clone' ? first : second;
    return route.fulfill({ json: { pr: { ...repo.pr, host: repo.host, repo: repo.repo }, items: needsAttention ? [item(1)] : [], complete: true } });
  });
  await page.route('**/git/files?*', (route) => route.fulfill({ json: { files: [] } }));
  await page.goto('/');
  const source = page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Source control', exact: true });
  await expect(source).toHaveAccessibleDescription('Open review comments, Failing CI checks, Uncommitted changes, Unpushed changes');
  for (const label of ['Open review comments', 'Failing CI checks', 'Uncommitted changes', 'Unpushed changes']) {
    await expect(source.locator(`.scm-warning[data-tip="${label}"]`)).toHaveCount(1);
  }
  await expect(source.locator('.scm-warning')).toHaveCount(4);
  await source.click();
  await expect(page.getByRole('group', { name: 'Approvals for PR #130' })).toContainText('0 approvals');
  const approved = page.getByRole('group', { name: 'Approvals for PR #78' });
  await expect(approved).toContainText('1 approval');
  await expect(approved).toContainText('@jules');
  await capture(page, 'multi-repo');
  await page.setViewportSize({ width: 900, height: 800 });
  await capture(page, 'multi-repo-narrow');
  needsAttention = false;
  await page.getByRole('button', { name: 'Refresh the repos', exact: true }).click();
  await expect(source.locator('.scm-warning')).toHaveCount(0);
  await expect(approved).toContainText('@jules');
});

test('change source control uses the Code repo names and keeps checkout and PR destinations', async ({ page }, testInfo) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/favicon/.test(message.location().url)) problems.push(message.text()); });
  const root = path.join(path.dirname(process.env.E2E_WORKSPACE!), `source-change-${testInfo.retry}`);
  const fixture = fileURLToPath(new URL('../apps/engine/test/fixtures/openspec/tdd-store', import.meta.url));
  fs.cpSync(fixture, root, { recursive: true });
  const ui = path.join(root, 'Planning frontend checkout');
  const aggregator = path.join(root, 'widget-planning-aggregator');
  const remote = 'example-company/widget-planning-ui';
  for (const dir of [ui, aggregator]) {
    fs.mkdirSync(dir);
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    git('commit', '--allow-empty', '-qm', 'Initial commit');
    git('switch', '-qc', 'feat/harden-auth');
    if (dir === ui) git('remote', 'add', 'origin', `https://github.com/${remote}.git`);
  }
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const response = await fetch(`${engine}/api/scopes`, { method: 'POST', headers, body: JSON.stringify({ kind: 'folder', path: root }) });
  expect(response.ok).toBeTruthy();
  const { id } = await response.json() as { id: string };
  const targets: ChangeReposPayload = { repos: [
    { kind: 'folder', path: ui }, { kind: 'folder', path: aggregator },
    { kind: 'repo', host: 'github.com', repo: 'example-company/widget-planning-pricing-service' },
  ] };
  const picked = await fetch(`${engine}/api/scopes/${id}/openspec/changes/harden-auth/repos`, {
    method: 'PUT', headers, body: JSON.stringify(targets),
  });
  if (!picked.ok) throw new Error(`Could not seed the change repos: ${picked.status} ${await picked.text()}`);
  const { repos } = await picked.json() as ChangeRepos;
  const uiScope = repos.find((repo) => repo.dir === ui)?.scopeId;
  expect(uiScope).toBeTruthy();
  await page.addInitScript(({ id, port, token }) => {
    localStorage.setItem('howlness.scope', id);
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
    window.open = (url) => { document.documentElement.dataset.openedPr = String(url); return null; };
  }, { id, port: Number(process.env.E2E_ENGINE_PORT ?? 8796), token });
  await page.route('**/api/scopes/*/open', (route) => route.fulfill({ json: { ok: true } }));
  await page.goto('/');
  await page.locator('.hz-scope', { hasText: path.basename(root) }).click();
  const code = page.getByRole('region', { name: 'Code', exact: true });
  const codeNames = code.locator('.os-repo .ws-env-repo-name');
  await expect(codeNames).toHaveText(['ui', 'aggregator', 'pricing-service']);
  const names = await codeNames.allInnerTexts();
  await code.screenshot({ path: testInfo.outputPath('code-names.png') });
  const views = page.getByRole('navigation', { name: 'Scope views' });
  await views.getByRole('button', { name: 'Source control', exact: true }).click();
  // The change's own repos, plus the store's checkout: the store is not one of the change's targets, and its own
  // warnings and pull request stay on the tab as their own column (sourceControl.ts, `· specs`).
  await expect(page.getByText(`4 repos of change harden-auth`)).toBeVisible();
  const headings = page.locator('.scm-col-head').getByRole('heading', { level: 2 });
  await expect(headings).toHaveText([/ · specs$/, ...names], { useInnerText: true });
  const uiColumn = page.locator('.scm-col').filter({ has: page.getByRole('heading', { name: 'ui', exact: true }) });
  // The column's name carries the folder, its remote and its path: the heading's tooltip, not the header's.
  await expect(uiColumn.getByRole('heading', { level: 2 })).toHaveAttribute('title', `Planning frontend checkout\n${remote}\n${ui}`);
  await expect(headings.last()).toHaveAttribute('title', /example-company\/widget-planning-pricing-service/);
  const first = uiColumn;
  const openFolder = first.getByRole('button', { name: `Open ${ui} in the file explorer`, exact: true });
  const openRequest = page.waitForRequest((request) => new URL(request.url()).pathname === `/api/scopes/${uiScope}/open`);
  await openFolder.focus();
  await expect(openFolder).toBeFocused();
  await page.keyboard.press('Enter');
  const request = await openRequest;
  expect(request.postDataJSON()).toEqual({ target: 'folder', path: ui });
  await first.getByRole('button', { name: 'Open PR #5 on GitHub', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-opened-pr', 'https://h.example/acme/widgets/pull/5');
  await expect(first.getByRole('button', { name: 'Rewrite PR with AI' })).toBeEnabled();
  await capture(page, 'change-source-wide');
  if (process.env.HOWLNESS_UI_AUDIT) {
    await first.locator('.scm-col-head').screenshot({ path: testInfo.outputPath('change-source-detail.png') });
    await page.evaluate(() => { document.documentElement.style.filter = 'blur(6px)'; });
    await page.screenshot({ path: testInfo.outputPath('change-source-hierarchy.png') });
    await page.evaluate(() => { document.documentElement.style.filter = ''; });
  }
  await page.setViewportSize({ width: 900, height: 800 });
  await capture(page, 'change-source-narrow');
  expect(await headings.locator('.scm-name').evaluateAll((names) => names.every((name) => name.scrollWidth <= name.clientWidth))).toBe(true);
  await headings.last().scrollIntoViewIfNeeded();
  await expect(headings.last()).toBeInViewport();
  await views.getByRole('button', { name: 'Sessions', exact: true }).click();
  await expect(codeNames).toHaveText(names);
  expect(problems).toEqual([]);
});
