import { test } from '@playwright/test';
import { checkWorkspacesRailHead, narrowWorkspacesRail } from './workspaces-rail';

test('a narrow Workspaces rail keeps the collapse button visible and as tall as Add', async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });
  await narrowWorkspacesRail(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await checkWorkspacesRailHead(page);
});