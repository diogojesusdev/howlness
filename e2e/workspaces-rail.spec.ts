import { expect, test } from '@playwright/test';
import { checkWorkspaceMasterPulse, checkPendingWorkspaceSwitch, checkReviewSessionSelection, checkReviewSessions, checkWorkspaceRename, checkWorkspaceSwitching, checkWorkspacesRailHead, narrowWorkspacesRail } from './workspaces-rail';

test('the Workspace Master pulses only while it is working', async ({ page }) => {
  await checkWorkspaceMasterPulse(page);
});

test('PR review sessions have a separate collapsible group above archived sessions', async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    window.__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });
  await page.goto('/');
  await checkReviewSessions(page);
});

test('bulk select covers the PR review rows of a workspace and of No workspace', async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    window.__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await checkReviewSessionSelection(page);
  expect(errors).toEqual([]);
});

test('workspace rename requires explicit confirmation and never starts on double-click', async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    window.__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await checkWorkspaceRename(page);
  expect(errors).toEqual([]);
});

test('workspace headers toggle once and revisit cached workspaces without fetching', async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    window.__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await checkWorkspaceSwitching(page);
  expect(errors).toEqual([]);
});

test('workspace headers keep their toggle while first opening a workspace', async ({ page }) => {
  await checkPendingWorkspaceSwitch(page);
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