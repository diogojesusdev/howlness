import { expect, type Page } from '@playwright/test';
import type { ReviewFreshness, ReviewThread } from '@howlness/protocol';

export async function checkGitHubNames(page: Page, reviewId: string, number: number): Promise<void> {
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
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /PR Reviews/ }).click();
  await page.locator('.hl-git-card', { hasText: `widgets #${number}` }).click();
  const overview = page.getByRole('region', { name: 'Pull request state' });
  await expect(overview.locator('[title="Author"]')).toContainText('Alice');
  await expect(overview.locator('[title="Approved"]')).toContainText('Riley');
  await overview.getByRole('button', { name: 'Show checks, people and description' }).click();
  await expect(overview.locator('[title="Assignees"]')).toContainText('no-profile, profile-fail');
  await expect(overview.locator('[title="Assignees"]')).toContainText('Sam');
  await expect(overview.locator('[title="Commented"]')).toContainText('Taylor');
  await expect(overview).not.toContainText('@example.com');
  const discussion = page.getByRole('region', { name: 'Threads on GitHub' });
  await expect(discussion.locator('[data-thread="950"]')).toContainText('Taylor');
  await expect(discussion.locator('.hl-review-reply')).toContainText('Alice');
  await discussion.getByText('General discussion', { exact: false }).click();
  await expect(discussion.locator('.hl-review-general').getByText(/Taylor/).last()).toBeVisible();
  await discussion.getByLabel('Filter comments').fill('Alice');
  await expect(discussion.locator('[data-thread="950"]')).toBeVisible();
  await expect(page.locator('.hl-review-people')).not.toContainText('@example.com');
}
