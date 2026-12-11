import { expect, test } from '@playwright/test';
import { checkWorkspaceSwitching, checkWorkspacesRailHead, narrowWorkspacesRail } from './workspaces-rail';

test('workspace headers select inactive workspaces and fold only the active workspace without fetching', async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    window.__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await checkWorkspaceSwitching(page);
  expect(errors).toEqual([]);
});

test('a narrow Workspaces rail keeps the collapse button visible and as tall as Add', async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });
  await narrowWorkspacesRail(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await checkWorkspacesRailHead(page);
});