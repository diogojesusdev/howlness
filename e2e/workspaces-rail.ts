import { expect, type Page } from '@playwright/test';
import type { AppState, Scope } from '@howlness/protocol';

/** Inactive headers select even if already expanded; only the active header folds, and revisits reuse reads. */
export async function checkWorkspaceSwitching(page: Page): Promise<void> {
  const scopes: Scope[] = ['Cache A', 'Cache B'].map((label, index) => ({
    id: `cache-${index}`, label, kind: 'folder', path: `C:\\cache-${index}`, addedAt: new Date().toISOString(),
  }));
  const counts = new Map<string, number>();
  await page.addInitScript(() => {
    localStorage.setItem('howlness.scope', 'cache-0');
    localStorage.setItem('howlness.rail.expanded', JSON.stringify({ 'cache-0': true }));
  });
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const state: AppState = await response.json();
    await route.fulfill({ json: { ...state, scopes, sessions: [] } });
  });
  await page.route(/\/api\/(?:scopes\/cache-\d\/git|agents\?|skills\?|mcp(?:\?|-presets))/, async (route) => {
    const url = new URL(route.request().url());
    const key = url.pathname + url.search;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    const json = url.pathname.endsWith('/git') ? { repos: [] }
      : url.pathname === '/api/agents' ? { agents: [] }
      : url.pathname === '/api/skills' ? { skills: [] }
      : url.pathname === '/api/mcp-presets' ? { presets: [] } : { servers: [], errors: [] };
    await route.fulfill({ json });
  });
  await page.reload();
  const a = page.locator('button.hz-scope').filter({ hasText: 'Cache A' });
  const b = page.locator('button.hz-scope').filter({ hasText: 'Cache B' });
  await expect(a).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => counts.get('/api/scopes/cache-0/git')).toBe(1);
  await b.click();
  await expect(b).toHaveClass(/active/);
  await expect.poll(() => counts.get('/api/scopes/cache-1/git')).toBe(1);
  await expect(page.locator('.hz-scope-icon .ws-spinner')).toHaveCount(0);
  const before = [...counts];
  await a.click();
  await expect(a).toHaveAttribute('aria-expanded', 'true');
  await expect(a).toHaveClass(/active/);
  await expect(page.locator('.hz-scope-icon .ws-spinner')).toHaveCount(0);
  expect([...counts]).toEqual(before);
  await a.click();
  await expect(a).toHaveAttribute('aria-expanded', 'false');
  await expect(a).toHaveClass(/active/);
  expect([...counts]).toEqual(before);
  await b.click();
  await expect(b).toHaveAttribute('aria-expanded', 'true');
  await expect(b).toHaveClass(/active/);
  await expect(page.locator('.hz-scope-icon .ws-spinner')).toHaveCount(0);
  expect([...counts]).toEqual(before);
  await a.click();
  await expect(a).toHaveAttribute('aria-expanded', 'true');
  await expect(a).toHaveClass(/active/);
  await expect(page.locator('.hz-scope-icon .ws-spinner')).toHaveCount(0);
  expect([...counts]).toEqual(before);
  await a.click();
  await expect(a).toHaveAttribute('aria-expanded', 'false');
  await expect(a).toHaveClass(/active/);
  expect([...counts]).toEqual(before);
  await a.click();
  await expect(a).toHaveAttribute('aria-expanded', 'true');
  await expect(a).toHaveClass(/active/);
  expect([...counts]).toEqual(before);
}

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
