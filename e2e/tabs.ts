import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Opens a workspace view by its name. The rarely used ones (Retro, Validate, Memory, My notes, Settings) wait under More.
 */
export async function openView(page: Page, name: string): Promise<void> {
  const nav = page.getByRole('navigation', { name: 'Scope views' });
  await expect(nav.getByRole('button', { name: /^More views/ })).toBeVisible();
  const tab = nav.getByRole('button', { name, exact: true });
  if (await tab.count()) { await tab.click(); return; }
  await nav.getByRole('button', { name: /^More views/ }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click();
}

/** Opens the one Settings page on a section, for every workspace. */
export async function openSettings(page: Page, section: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Sections' }).locator('..').getByRole('button', { name: 'Settings', exact: true }).click();
  const every = page.getByRole('radio', { name: 'Every workspace' });
  if (await every.count()) await every.click();
  await page.getByRole('tablist', { name: 'Settings sections' }).getByRole('tab', { name: new RegExp(`^${section}`) }).click();
}

/** The composer's one settings button. */
export const promptSettings = (page: Page): Locator => page.getByRole('button', { name: /^Prompt settings/ });

/** Opens the composer's settings on one row (model, thinking, context, skills…). */
export async function openPicker(page: Page, row: string): Promise<void> {
  await promptSettings(page).click();
  await page.locator(`.hl-picker-btn[data-row="${row}"]`).click();
}
