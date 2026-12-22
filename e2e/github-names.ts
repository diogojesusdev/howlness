import { expect, type Page } from '@playwright/test';
import type { ReviewFreshness, ReviewThread } from '@howlness/protocol';

export async function checkGitHubNames(page: Page, reviewId: string): Promise<void> {
  await page.route(`**/api/reviews/${reviewId}/freshness`, async (route) => {
    const response = await route.fetch();
    const data = await response.json() as ReviewFreshness;
    if (!data.pr) throw new Error('Review has no pull request details');
    data.pr.author = 'profile-author';
    data.pr.assignees = ['profile-assignee', 'no-profile', 'profile-fail'];
    data.pr.reviewers = [
      { login: 'profile-reviewer', state: 'APPROVED' },
      { login: 'profile-commenter', state: 'COMMENTED' },
    ];
    data.pr.comments = [{ author: 'profile-commenter', body: 'General comment', url: 'https://h.example/comment', createdAt: '' }];
    await route.fulfill({ response, json: data });
  });
  await page.route(`**/api/reviews/${reviewId}/threads`, async (route) => {
    const response = await route.fetch();
    const data = await response.json() as { viewer: string | null; threads: ReviewThread[] };
    const thread = data.threads[0];
    if (!thread?.replies[0]) throw new Error('Expected a review thread with a reply');
    thread.author = 'profile-commenter';
    thread.authorName = 'Taylor Example (taylor@example.com)';
    thread.replies[0].author = 'profile-author';
    thread.replies[0].authorName = 'Alice Example (alice@example.com)';
    await route.fulfill({ response, json: data });
  });
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR reviews/ }).click();
  await page.locator(`[data-review="${reviewId}"] .rv-row-main`).click();
  const facts = page.getByRole('group', { name: 'Pull request facts' });
  await expect(facts).toContainText('Alice');
  await expect(facts.locator('[data-tip^="Approved by"]')).toHaveAttribute('data-tip', /Riley/);
  await expect(facts).not.toContainText('@example.com');
  const thread = page.locator('[data-thread="950"]');
  if (await thread.getByRole('button', { name: 'Unfold this conversation' }).count()) await thread.getByRole('button', { name: 'Unfold this conversation' }).click();
  await expect(thread).toContainText('Taylor');
  await expect(thread).toContainText('Alice');
  const panel = page.getByRole('region', { name: 'Review', exact: true });
  await panel.getByRole('tab', { name: /Comments/ }).click();
  await expect(panel.locator('.rv-said')).toContainText('Taylor');
  await expect(panel).not.toContainText('@example.com');
}
