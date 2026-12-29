import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Picking a change in the rail of an OpenSpec workspace.
 *
 * Every open change is its own card under the workspace: clicking the Change Master card (its main control) opens the
 * change master, expands that change's sessions and selects the change for the OpenSpec Overview column. "Other" keeps
 * its plain foldable head. An archived change with no live session has no card, and the column falls back to the first
 * open change when the picked one is archived or gone.
 */

/** One locator-safe literal: change names are folder names, but a regex must not read `.` as "any". */
const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The active workspace's card in the rail. */
export const activeScope = (page: Page): Locator =>
  page.locator('.hz-scope-node', { has: page.locator('.hz-scope.active') });

/** The OpenSpec Overview column of the Sessions tab, by its id: alone in the panel it has no tab to be named by. It is where the picked change shows (the progress column is hidden). */
export const openspecPanel = (page: Page): Locator => page.locator('#right-panel-pane-graph');

/** Every change group of the active workspace, in rail order ("Other", the untagged sessions, included). */
export const changeGroups = (page: Page): Locator => activeScope(page).locator('.hz-change-main, .hz-group-head');

/** The group header of one change, matched on its whole label. */
export const changeGroup = (page: Page, name: string): Locator =>
  changeGroups(page).filter({ has: page.locator('.hz-group-label', { hasText: new RegExp(`^${literal(name)}$`) }) });

/** The labels of the change groups on screen, without "Other" (which is not a change). */
export async function changeLabels(page: Page): Promise<string[]> {
  const labels = await activeScope(page).locator('.hz-group-label').allInnerTexts();
  return labels.map((label) => label.trim()).filter((label) => label && label !== 'Other');
}

/** Starts a change from the workspace row's + menu: the top bar has no New change button (ADR-0082). */
export async function startNewChange(page: Page): Promise<void> {
  const scope = activeScope(page);
  await scope.hover();
  await scope.getByRole('button', { name: /^New in .*OpenSpec change/ }).click();
  await page.getByRole('menuitem', { name: 'New change', exact: true }).click();
}

/** Opens the workspace's session list when it is folded: the change groups live inside it. */
export async function showChangeGroups(page: Page): Promise<void> {
  const scope = activeScope(page);
  const caret = scope.locator('.hz-scope-caret');
  // The caret's own state, not the presence of the list: a list that has nothing in it yet still renders nothing, and
  // clicking the caret then folds it instead of opening it.
  if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click();
  await expect(changeGroups(page).first()).toBeVisible({ timeout: 30_000 });
}

/** Brings the side panel's OpenSpec Overview tab forward, when another one was picked. */
export async function showOverview(page: Page): Promise<void> {
  await expect(openspecPanel(page)).toBeAttached();
  const tab = page.getByRole('tab', { name: /^OpenSpec Overview/ });
  // It is the panel's only view until the session has artifacts, a side chat, sub-agents or commands: no tab row then.
  if ((await tab.count()) > 0 && (await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
}

/** Waits for the change graph, which is all OpenSpec Overview shows (ADR-0037). */
export async function showGraph(page: Page): Promise<void> {
  await showOverview(page);
  await expect(openspecPanel(page).getByRole('radio', { name: 'Summary' })).toHaveCount(0);
  await expect(openspecPanel(page).locator('.os-change-title')).toBeVisible({ timeout: 30_000 });
}

/**
 * Picks a change for the OpenSpec Overview column the way a person does: clicking its Change Master card. That click
 * opens the Change Master, expands that change's sessions and picks the change for the panel.
 */
export async function pickChange(page: Page, name: string): Promise<void> {
  // The column only exists in the Sessions tab, and that is where the pick shows.
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Sessions', exact: true }).click();
  await showChangeGroups(page);
  const group = changeGroup(page, name);
  await expect(group, `a group for change ${name}`).toHaveCount(1);
  // The column names the change it shows, by the folder it reads: the pick landed. The Overview titles the change
  // with the app's own tooltip (`data-tip`), its title text otherwise the same as the progress column's.
  // The rail can still be moving (another card expanding) when the click lands, so it is clicked until the pick shows.
  await expect(async () => {
    await group.click();
    await showOverview(page);
    await expect(openspecPanel(page).locator('.os-change-title'))
      .toHaveAttribute('data-tip', new RegExp(`changes/${literal(name)}(/|$)`), { timeout: 15_000 });
  }).toPass({ timeout: 45_000 });
  await showGraph(page);
}
