import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * A walk over every screen: the top-bar sections, every scope view of a plain folder and of an OpenSpec store, every
 * change, artifact, spec and the OpenSpec settings, then the Sessions panel's sections. After each screen it checks
 * what a person would notice at once: a script error, a failed request, a Vite error overlay, a horizontal scrollbar,
 * text such as "undefined" or "[object Object]", and an empty main area. Screenshots go to the test's output folder.
 */

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const plainName = path.basename(workspace);
const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'engine', 'test', 'fixtures', 'openspec', 'tdd-store');
const storeDir = path.join(path.dirname(workspace), 'openspec-screens-store');
const storeName = path.basename(storeDir);

let problems: string[] = [];

test.beforeEach(async ({ page }) => {
  problems = [];
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: TOKEN });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const url = message.location().url;
    // The dev server has no favicon; the desktop shell sets its own icon.
    if (/favicon\.ico$/.test(url)) return;
    problems.push(`console error: ${message.text()}${url ? ` (${url})` : ''}`);
  });
  page.on('pageerror', (error) => problems.push(`script error: ${error.message}`));
  page.on('requestfailed', (request) => {
    // Navigations away and cancelled polls are not failures of a screen.
    if (!/ERR_ABORTED|NS_BINDING_ABORTED/.test(request.failure()?.errorText ?? '')) problems.push(`request failed: ${request.method()} ${request.url()} ${request.failure()?.errorText}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/')) problems.push(`HTTP ${response.status()}: ${response.request().method()} ${response.url()}`);
  });
});

async function addScope(dir: string): Promise<void> {
  const response = await fetch(`${ENGINE}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: dir }),
  });
  expect(response.ok).toBe(true);
}

async function openScope(page: Page, name: string): Promise<void> {
  const scope = page.locator('.hz-scope', { hasText: name }).first();
  await expect(scope).toBeVisible({ timeout: 20_000 });
  await scope.click();
  await expect(page.locator('.hz-id h2').first()).toHaveText(name);
}

let shots = 0;

/** Looks at the screen the way a person would, and keeps a picture of it. */
async function sane(page: Page, label: string): Promise<void> {
  await page.waitForTimeout(250);
  const report = await page.evaluate(() => {
    const body = document.body.innerText;
    const bad = ['undefined', '[object Object]', 'NaN', 'null'].filter((word) => new RegExp(`(^|[^\\w.])${word.replace(/[[\]]/g, '\\$&')}([^\\w]|$)`).test(body));
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      bad,
      overlay: !!document.querySelector('vite-error-overlay'),
      empty: body.trim().length < 20,
    };
  });
  shots += 1;
  const file = test.info().outputPath(`${String(shots).padStart(2, '0')}-${label.replace(/[^\w]+/g, '-')}.png`);
  await page.screenshot({ path: file, fullPage: false });
  await test.info().attach(label, { path: file, contentType: 'image/png' });
  const where = `[${label}]`;
  expect(report.overlay, `${where} a Vite error overlay is showing`).toBe(false);
  expect(report.empty, `${where} the screen is empty`).toBe(false);
  expect(report.overflow, `${where} the page scrolls sideways by ${report.overflow}px`).toBeLessThanOrEqual(1);
  expect(report.bad, `${where} the screen prints ${report.bad.join(', ')}`).toEqual([]);
  expect(problems, `${where} problems since the start`).toEqual([]);
}

const sections = (page: Page) => page.getByRole('navigation', { name: 'Sections' });
const views = (page: Page) => page.getByRole('navigation', { name: 'Scope views' });

/** Clicks every button of a navigation in turn, checking each screen. */
async function everyView(page: Page, prefix: string): Promise<string[]> {
  const nav = views(page);
  const count = await nav.getByRole('button').count();
  const seen: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const button = nav.getByRole('button').nth(index);
    const name = (await button.innerText()).replace(/\s+/g, ' ').trim() || `view ${index}`;
    await button.click();
    await sane(page, `${prefix} · ${name}`);
    seen.push(name);
  }
  return seen;
}

test('every screen of the app renders without errors, overflow or placeholder text', async ({ page }) => {
  test.setTimeout(420_000);
  if (!fs.existsSync(storeDir)) fs.cpSync(fixture, storeDir, { recursive: true });
  await addScope(workspace);
  await addScope(storeDir);
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Repos & folders' })).toBeVisible({ timeout: 90_000 });
  await sane(page, 'home');

  // The three sections of the top bar.
  await sections(page).getByRole('button', { name: /PR Reviews/ }).click();
  await expect(page.getByRole('heading', { name: 'PR Reviews' })).toBeVisible();
  await sane(page, 'PR Reviews');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  for (const group of ['Agent backend', 'OpenRouter', 'Defaults', 'Approvals', 'Hosts', 'About']) {
    await expect(page.getByRole('region', { name: group }).first(), `Settings has ${group}`).toBeVisible();
  }
  await sane(page, 'Settings');
  await sections(page).getByRole('button', { name: /Harness/ }).click();
  await expect(page.getByRole('heading', { name: 'Repos & folders' })).toBeVisible();

  // A plain folder: every one of its views, and none of OpenSpec's.
  await openScope(page, plainName);
  const plain = await everyView(page, 'plain folder');
  expect(plain.length).toBeGreaterThanOrEqual(3);
  expect(plain.some((name) => /OpenSpec/.test(name))).toBe(false);

  // The store: its views include OpenSpec.
  await openScope(page, storeName);
  const store = await everyView(page, 'store');
  expect(store.some((name) => /OpenSpec/.test(name))).toBe(true);

  // OpenSpec tab: every change, archived change and spec in the list; every artifact of a change; the settings.
  await views(page).getByRole('button', { name: /OpenSpec/ }).click();
  const list = page.getByRole('navigation', { name: 'OpenSpec changes' });
  await expect(list.locator('.os-row').first()).toBeVisible({ timeout: 30_000 });
  for (const fold of await list.locator('.os-fold').all()) {
    if ((await fold.getAttribute('aria-expanded')) === 'false') await fold.click();
  }
  const rows = await list.locator('.os-row').count();
  expect(rows).toBeGreaterThanOrEqual(2);
  for (let index = 0; index < rows; index += 1) {
    const row = list.locator('.os-row').nth(index);
    const name = (await row.innerText()).replace(/\s+/g, ' ').trim().slice(0, 40);
    await row.click();
    await sane(page, `OpenSpec · ${name}`);
    const artifacts = page.getByRole('tablist', { name: 'Artifacts' }).getByRole('tab');
    const tabs = await artifacts.count();
    for (let tab = 0; tab < tabs; tab += 1) {
      const artifact = artifacts.nth(tab);
      const title = (await artifact.innerText()).replace(/\s+/g, ' ').trim();
      await artifact.click();
      await sane(page, `OpenSpec · ${name} · ${title}`);
    }
  }
  await page.getByRole('button', { name: 'OpenSpec settings' }).click();
  await expect(page.getByRole('region', { name: 'OpenSpec settings' })).toBeVisible();
  await sane(page, 'OpenSpec settings');

  // Sessions tab of the store: the panel with the change's sections.
  await views(page).getByRole('button', { name: 'Sessions' }).click();
  const panel = page.getByRole('complementary', { name: 'OpenSpec' });
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await panel.getByRole('combobox', { name: 'Change' }).selectOption('harden-auth');
  for (const region of ['Checks', 'Repos', 'Memory']) {
    await expect(panel.getByRole('region', { name: region }).first(), `the panel has ${region}`).toBeVisible({ timeout: 30_000 });
  }
  await sane(page, 'Sessions panel · harden-auth');
});

test('the main screens still fit a small window', async ({ page }) => {
  test.setTimeout(240_000);
  if (!fs.existsSync(storeDir)) fs.cpSync(fixture, storeDir, { recursive: true });
  await addScope(workspace);
  await addScope(storeDir);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Repos & folders' })).toBeVisible({ timeout: 90_000 });
  await sane(page, 'small · home');
  await openScope(page, storeName);
  await views(page).getByRole('button', { name: /OpenSpec/ }).click();
  await expect(page.getByRole('navigation', { name: 'OpenSpec changes' }).locator('.os-row').first()).toBeVisible({ timeout: 30_000 });
  await sane(page, 'small · OpenSpec');
  await views(page).getByRole('button', { name: 'Sessions' }).click();
  await expect(page.getByRole('complementary', { name: 'OpenSpec' })).toBeVisible({ timeout: 30_000 });
  await sane(page, 'small · Sessions');
  await sections(page).getByRole('button', { name: /PR Reviews/ }).click();
  await sane(page, 'small · PR Reviews');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await sane(page, 'small · Settings');
});
