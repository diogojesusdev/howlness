import { expect, type Page } from '@playwright/test';

/** Shrinks the Workspaces rail to its minimum and shows the Copilot app import, so the header has to wrap. */
export async function narrowWorkspacesRail(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('howlness.layout.rail', '200'));
  await page.route('**/api/copilot/app', (route) => route.fulfill({ json: { installed: true } }));
}

export async function checkWorkspacesRailHead(page: Page): Promise<void> {
  const rail = page.locator('.hz-rail');
  const add = rail.getByRole('button', { name: 'Add', exact: true });
  const collapse = rail.getByRole('button', { name: 'Collapse the repos and folders panel' });
  await expect(rail.getByRole('button', { name: /Import from Copilot/ })).toBeVisible();
  await expect(collapse).toBeVisible();

  const railBox = (await rail.boundingBox())!;
  const collapseBox = (await collapse.boundingBox())!;
  const addBox = (await add.boundingBox())!;
  expect(railBox.width).toBeLessThanOrEqual(210);
  expect(collapseBox.x).toBeGreaterThanOrEqual(railBox.x);
  expect(collapseBox.x + collapseBox.width).toBeLessThanOrEqual(railBox.x + railBox.width);
  expect(collapseBox.height).toBeCloseTo(addBox.height, 0);
  expect(collapseBox.y + collapseBox.height).toBeLessThanOrEqual(addBox.y + 0.5);

  await collapse.click();
  await expect(collapse).toHaveCount(0);
}
