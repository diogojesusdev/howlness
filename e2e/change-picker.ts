import { expect, type Locator, type Page } from '@playwright/test';

/** The "Change" row on the current workspace's card in the rail. */
export const changeRow = (page: Page): Locator =>
  page.locator('.hz-scope-node', { has: page.locator('.hz-scope.active') }).locator('.hz-change');

/** Picks a change (open or archived) from the rail's Change selector. */
export async function pickChange(page: Page, name: string): Promise<void> {
  const row = changeRow(page);
  const button = row.locator('.hz-change-btn');
  // Clicking the open folder again folds its card; the Change row lives inside it.
  if (await row.count() === 0) {
    await page.locator('.hz-scope-node', { has: page.locator('.hz-scope.active') }).getByRole('button', { name: /^Show sessions in / }).click();
  }
  await expect(button).toBeVisible({ timeout: 30_000 });
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  await row.getByRole('option').filter({ has: page.locator('.hz-change-name', { hasText: new RegExp(`^${name}$`) }) }).getByRole('button').click();
  await expect(button).toContainText(name);
}
