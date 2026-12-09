import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * OpenSpec Phase 4 extras in the Sessions tab's panel: a custom stage shows
 * among the stage buttons and in the Checks strip, a question answered in its
 * session lands in the questions log, and the step bar shows what the step cost.
 */
const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'engine', 'test', 'fixtures', 'openspec', 'tdd-store');
const storeDir = path.join(path.dirname(workspace), 'openspec-extras-store');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: TOKEN });
});

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`${ENGINE}${url}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.ok, `${method} ${url}`).toBe(true);
  return (await response.json()) as T;
}

async function openScope(page: Page, name: string): Promise<void> {
  const scope = page.locator('.hz-scope', { hasText: name }).first();
  await expect(scope).toBeVisible({ timeout: 20_000 });
  await scope.click();
  await expect(page.locator('.hz-id h2').first()).toHaveText(name);
}

/** A tab of the OpenSpec side panel (Change, Code, Sessions, Store). */
async function panelTab(page: Page, name: 'Change' | 'Code' | 'Sessions' | 'Store'): Promise<void> {
  const tab = page.getByRole('complementary', { name: 'OpenSpec' }).getByRole('tablist', { name: 'OpenSpec panel' }).getByRole('tab', { name: new RegExp(`^${name}`) });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

test('the panel shows a custom stage, the cost per step and the answered questions of a change', async ({ page }) => {
  test.setTimeout(240_000);
  if (!fs.existsSync(storeDir)) fs.cpSync(fixture, storeDir, { recursive: true });
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: storeDir });
  const base = `/api/scopes/${scope.id}/openspec`;
  await api('PUT', `${base}/settings`, {
    customStages: [{ name: 'Lint check', step: 'Apply', task: 'Lint the code of {change}.', check: true, icon: '🧹' }],
  });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-extras-store');
  const panel = page.getByRole('complementary', { name: 'OpenSpec' });
  await panel.getByRole('combobox', { name: 'Change' }).selectOption('harden-auth');

  // The custom stage is a check of the Checks strip (Code tab), not an entry of its step's menu (Change tab).
  await panelTab(page, 'Code');
  const checks = panel.getByRole('region', { name: 'Checks' });
  await expect(checks.getByRole('checkbox', { name: 'Run Lint check' })).toBeChecked();
  await panelTab(page, 'Change');
  await panel.getByRole('button', { name: 'Other actions of Apply' }).click();
  await expect(page.getByRole('menuitem', { name: /Update change/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Lint check/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Other actions of Propose' }).click();
  await expect(page.getByRole('menuitem', { name: /Summary/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Other actions of Archive' }).click();
  await expect(page.getByRole('menuitem', { name: /Quick archive/ })).toBeDisabled();
  await page.keyboard.press('Escape');

  // Run only the custom check; its session asks a question, answered in the chat.
  await panelTab(page, 'Code');
  await checks.getByRole('checkbox', { name: 'Run Code review' }).uncheck();
  await checks.getByRole('checkbox', { name: 'Run Code quality' }).uncheck();
  await checks.getByRole('button', { name: /Run 1 check/ }).click();
  await expect(page.locator('.hl-session-title')).toHaveText('Lint check · harden-auth', { timeout: 30_000 });
  await page.getByRole('textbox', { name: 'Message' }).fill('[ask] Which linter?');
  await page.getByRole('button', { name: 'Send' }).click();
  const card = page.locator('.hl-ask');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await page.getByRole('radio', { name: /The focused change/ }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(card).toContainText('The focused change');

  // The panel's log (Sessions tab) lists it under Apply, and the Apply step (Change tab) shows its cost.
  await panelTab(page, 'Sessions');
  const log = panel.getByRole('region', { name: 'Questions and decisions' });
  await expect(log.getByRole('group', { name: 'Apply questions' })).toContainText('Which approach should I take for the change?', { timeout: 30_000 });
  await expect(log).toContainText('The focused change (recommended)');
  await panelTab(page, 'Change');
  await expect(panel.locator('.os-stage', { hasText: 'Apply' }).locator('.os-cost')).toHaveText(/^\$/);
  await expect(panel.locator('.os-cost-total')).toHaveText(/^\$/);
});
