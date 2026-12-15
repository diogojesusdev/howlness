import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { PrCommentItem, PrComments, ScopeGitRepo } from '../packages/protocol/src/index';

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
    pr: { number: 130, title: 'Keep pricing responsive', url: 'https://github.com/example/pricing/pull/130', state: 'OPEN', draft: false },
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
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Source control', exact: true }).click();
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
