import fs from 'node:fs';
import { openView } from './tabs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { changeGroup, changeLabels, openspecPanel, pickChange, showChangeGroups } from './change-picker';
import { finishApply, pickCodeRepo } from './openspec-repos';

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
  // The version lookup asks GitHub, which rate-limits shared runners: answer it here so the screens do not depend on it.
  await page.route('**/api/releases/latest', (route) => route.fulfill({ json: { version: '0.0.0', tag: 'v0.0.0', name: 'v0.0.0', notes: '', url: 'https://github.com/', publishedAt: null } }));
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

async function addScope(dir: string): Promise<string> {
  const response = await fetch(`${ENGINE}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: dir }),
  });
  expect(response.ok).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

async function openScope(page: Page, name: string): Promise<void> {
  const scope = page.locator('.hz-scope', { hasText: name }).first();
  await expect(scope).toBeVisible({ timeout: 20_000 });
  await scope.click();
  await expect(page.locator('h2.hz-name')).toHaveText(name);
}

let shots = 0;

/** Looks at the screen the way a person would, and keeps a picture of it. */
async function sane(page: Page, label: string): Promise<void> {
  await page.waitForTimeout(250);
  const report = await page.evaluate(() => {
    const body = document.body.innerText;
    const bad = ['undefined', '[object Object]', 'NaN', 'null'].filter((word) => new RegExp(`(^|[^\\w.])${word.replace(/[[\]]/g, '\\$&')}([^\\w]|$)`).test(body));
    // The Change progress column clips its own content instead of widening the page, so it needs its own check.
    const rail = document.querySelector('.os-progress-col');
    const graph = document.querySelector('[role="radiogroup"][aria-label="How the change is shown"] [aria-checked="true"]')?.textContent?.trim() === 'Graph';
    const labels = rail ? [...rail.querySelectorAll('.ws-row-label')].map((node) => node.textContent?.trim() ?? '') : [];
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      railOverflow: rail ? rail.scrollWidth - rail.clientWidth : 0,
      labels: labels.filter((label) => label === 'Checks' || label === 'Code'),
      graph,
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
  expect(report.railOverflow, `${where} the Change progress column clips ${report.railOverflow}px of content`).toBeLessThanOrEqual(1);
  // In the graph the Code group comes first and the Checks strip then sits in the Apply step's panel below it; the
  // Summary keeps Checks above Code.
  if (report.graph && report.labels.length === 2) expect(report.labels, `${where} the column shows Code above Checks`).toEqual(['Code', 'Checks']);
  expect(report.bad, `${where} the screen prints ${report.bad.join(', ')}`).toEqual([]);
  expect(problems, `${where} problems since the start`).toEqual([]);
}

const sections = (page: Page) => page.getByRole('navigation', { name: 'Sections' });
const views = (page: Page) => page.getByRole('navigation', { name: 'Scope views' });

/** Clicks every button of a navigation in turn, checking each screen. */
async function everyView(page: Page, prefix: string): Promise<string[]> {
  const nav = views(page);
  const more = nav.getByRole('button', { name: /^More views/ });
  await expect(more).toBeVisible();
  const tabs = nav.locator('button.hz-tab');
  const count = await tabs.count();
  const seen: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const button = tabs.nth(index);
    const name = ((await button.getAttribute('aria-label')) ?? (await button.innerText())).replace(/\s+/g, ' ').trim() || `view ${index}`;
    await button.click();
    await sane(page, `${prefix} · ${name}`);
    seen.push(name);
  }
  // The rarely used views wait under More; an open one shows as a tab.
  await more.click();
  const extra = (await page.getByRole('menuitem').locator('.hz-more-name').allInnerTexts()).map((name) => name.trim());
  await page.keyboard.press('Escape');
  for (const name of extra) {
    await openView(page, name);
    await sane(page, `${prefix} · ${name}`);
    seen.push(name);
  }
  return seen;
}

test('every screen of the app renders without errors, overflow or placeholder text', async ({ page }) => {
  test.setTimeout(420_000);
  if (!fs.existsSync(storeDir)) fs.cpSync(fixture, storeDir, { recursive: true });
  await addScope(workspace);
  // The Checks row shows once Apply has run (12d2e19), and Apply needs the change's code repo picked (5024747).
  const storeId = await addScope(storeDir);
  await pickCodeRepo(storeId, 'harden-auth', storeDir);
  await finishApply(storeId, 'harden-auth');
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  await sane(page, 'home');

  // The three sections of the top bar.
  await sections(page).getByRole('button', { name: /PR reviews/ }).click();
  await expect(page.getByRole('heading', { name: 'PR reviews' })).toBeVisible();
  await sane(page, 'PR reviews');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  // One Settings page with one list of sections; each section's cards are named regions.
  const settingsTabs = page.getByRole('tablist', { name: 'Settings sections' });
  for (const [tab, groups] of [
    ['Models', ['Models', 'Defaults for new sessions', 'Runbook generator']],
    ['GitHub', ['GitHub hosts']],
    ['Jira', ['Jira defaults']],
    ['Skills', []], ['Personas', []], ['MCP servers', []], ['CLI tools', []], ['Agentic hooks', ['Agentic hooks']],
    ['Permissions', ['Permissions']],
    ['OpenSpec', ['OpenSpec stages', 'Stages Configuration']],
    ['Memory: about you', []],
    ['App', ['Text size', 'About']],
  ] as const) {
    await settingsTabs.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
    for (const group of groups) {
      await expect(page.getByRole('region', { name: group, exact: true }).first(), `Settings > ${tab} has ${group}`).toBeVisible();
    }
    await sane(page, `Settings > ${tab}`);
  }
  await expect(page.getByRole('region', { name: 'Validate' })).toHaveCount(0);
  await sections(page).getByRole('button', { name: /Workspace/ }).click();
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible();

  // A plain folder: every one of its views, and none of OpenSpec's.
  await openScope(page, plainName);
  const plain = await everyView(page, 'plain folder');
  expect(plain.length).toBeGreaterThanOrEqual(3);
  expect(plain.some((name) => /OpenSpec/.test(name))).toBe(false);

  // The store: the same views plus OpenSpec validate, always in the row, and Retro under More; the change itself lives in the Sessions tab's column.
  // Its Files tab is called OpenSpec artifacts.
  await openScope(page, storeName);
  const store = await everyView(page, 'store');
  expect(store).toContain('OpenSpec artifacts');
  await expect(views(page).getByRole('button', { name: 'OpenSpec validate', exact: true })).toBeVisible();
  expect(store).toContain('Retro');
  expect(store).toContain('OpenSpec validate');

  // The OpenSpec Overview column: every open change the rail groups, and every file of each. An archived change with no
  // live session has no group of its own (c5703232), so that screen is reached the way the app still can: the column
  // remembers the folder's last pick, and says the change is archived. The progress tab is hidden, so the Overview is
  // the side panel's one OpenSpec tab.
  await views(page).getByRole('button', { name: 'Sessions' }).click();
  await expect(page.getByRole('tab', { name: 'OpenSpec progress', exact: true })).toHaveCount(0);
  const panel = openspecPanel(page);
  await expect(panel).toBeVisible({ timeout: 30_000 });
  // The Overview is the graph alone: its Summary is deprecated and no longer shown (ADR-0037).
  await expect(panel.getByRole('radio', { name: 'Summary' })).toHaveCount(0);
  // The rail fills its groups once it has read openspec/; wait for that instead of reading it mid-load.
  await showChangeGroups(page);
  const changes = await changeLabels(page);
  expect(changes.length).toBeGreaterThanOrEqual(2);
  for (const change of changes) {
    await pickChange(page, change);
    await expect(panel.locator('.os-change-title')).toBeVisible({ timeout: 30_000 });
    await sane(page, `OpenSpec Overview · ${change}`);
    const files = panel.getByRole('group', { name: 'Change files' });
    if (await files.count() === 0) await panel.getByRole('button', { name: /\bArtifacts$/ }).click();
    // The file chips, not their reviewed ticks.
    const chips = files.locator('.ws-file-bubble');
    const count = await chips.count();
    for (let index = 0; index < count; index += 1) {
      const chip = chips.nth(index);
      if (await chip.isDisabled()) continue;
      const title = (await chip.innerText()).replace(/\s+/g, ' ').trim();
      await chip.click();
      // A folder of several files opens a menu first.
      const item = page.getByRole('menuitem').first();
      if (await item.isVisible().catch(() => false)) await item.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await sane(page, `OpenSpec Overview · ${change} · ${title}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await openView(page, 'Retro');
    await sane(page, `Retro · ${change}`);
  }

  // The archived change: no group of its own, but the column keeps showing it when it is the folder's remembered pick,
  // and says it is archived. The change picker in the top bar lists archived changes.
  const overviewResponse = await fetch(`${ENGINE}/api/scopes/${storeId}/openspec`, { headers: { authorization: `Bearer ${TOKEN}` } });
  expect(overviewResponse.ok).toBe(true);
  const overview = await overviewResponse.json() as { archived: { id: string; name: string }[] };
  const archived = overview.archived.find((change) => change.name === 'add-profile-photo');
  expect(archived, 'the store fixture has an archived change').toBeTruthy();
  expect(changes).not.toContain('add-profile-photo');
  // On the Sessions tab already: coming back to it would bring the open session's change into view again.
  await views(page).getByRole('button', { name: 'Sessions' }).click();
  await page.getByRole('button', { name: /^Current OpenSpec change/ }).click();
  await page.getByRole('option', { name: /add-profile-photo/ }).click();
  await expect(panel.locator('.os-change-title')).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator('.os-archived-note')).toContainText('This change is archived');
  await sane(page, 'OpenSpec Overview · add-profile-photo (archived)');

  await views(page).getByRole('button', { name: 'OpenSpec artifacts' }).click();
  // The old Validate · Settings · Memory tools are gone from the workspace's OpenSpec artifacts: validation is the
  // workspace's OpenSpec Validate tab and the stage configuration lives in Settings → OpenSpec; the workspace's own
  // Memories view is untouched.
  await expect(page.getByRole('button', { name: 'Validate · Settings · Memory' })).toHaveCount(0);
  await sane(page, 'OpenSpec artifacts');

  // The change's own rows in the column: the Code region with the repo's lane, and the Checks strip in the Apply step's
  // panel. (The Repos block under the drawing only shows when it has something to do: add a repo, prepare, a warning.)
  await views(page).getByRole('button', { name: 'Sessions' }).click();
  await pickChange(page, 'harden-auth');
  await expect(panel.getByRole('region', { name: 'Code' })).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByRole('button', { name: /^Apply:/ })).toBeVisible({ timeout: 30_000 });
  await panel.getByRole('button', { name: /^Apply:/ }).click();
  await expect(panel.getByRole('group', { name: 'Checks of the code' })).toBeVisible({ timeout: 30_000 });
  await sane(page, 'Sessions · harden-auth');
  await panel.getByRole('button', { name: 'Close the step detail' }).click();
  await views(page).getByRole('button', { name: 'OpenSpec artifacts' }).click();
  await sane(page, 'OpenSpec artifacts · harden-auth files');
});

test('the main screens still fit a small window', async ({ page }) => {
  test.setTimeout(240_000);
  if (!fs.existsSync(storeDir)) fs.cpSync(fixture, storeDir, { recursive: true });
  await addScope(workspace);
  await addScope(storeDir);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible({ timeout: 90_000 });
  await sane(page, 'small · home');
  await openScope(page, storeName);
  await views(page).getByRole('button', { name: 'Sessions' }).click();
  const panel = openspecPanel(page);
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await sane(page, 'small · Sessions');
  for (const name of ['OpenSpec artifacts', 'OpenSpec validate', 'Retro']) {
    await openView(page, name);
    await sane(page, `small · ${name}`);
  }
  await sections(page).getByRole('button', { name: /PR reviews/ }).click();
  await sane(page, 'small · PR reviews');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await sane(page, 'small · Settings');
});
