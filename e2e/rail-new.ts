import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Clicks the + on a workspace row to start a new session. On a plain folder it starts the session at once; on an
 * OpenSpec workspace it opens a menu offering "New session" and "New OpenSpec change", so the New session item is
 * picked there.
 */
export async function newSessionFromRail(page: Page, button: Locator): Promise<void> {
  await button.click();
  const item = page.getByRole('menuitem', { name: 'New session', exact: true });
  if (await item.isVisible().catch(() => false)) await item.click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 15_000 });
}
