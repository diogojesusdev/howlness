import fs from 'node:fs';
import { openView } from './tabs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { ChangeDetail } from '@howlness/protocol';
import { openspecPanel, pickChange, showGraph, showOverview } from './change-picker';
import { newSessionFromRail } from './rail-new';
import { finishApply, pickCodeRepo } from './openspec-repos';

/**
 * OpenSpec Phase 4 extras in the Sessions tab's panel: a custom stage shows
 * among the stage buttons and in the Checks strip, a question answered in its
 * session lands in the questions log, and the step bar shows what the step cost.
 */
const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'engine', 'test', 'fixtures', 'openspec', 'tdd-store');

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
  await expect(page.locator('h2.hz-name')).toHaveText(name);
}

test('All changes opens with fresh rows and marks live refreshes', async ({ page }, testInfo) => {
  const root = path.join(path.dirname(workspace), `board-fresh-store-${testInfo.retry}`);
  fs.cpSync(fixture, root, { recursive: true });
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: root });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openScope(page, path.basename(root));

  const tab = page.getByRole('tab', { name: /^All changes/ });
  const board = page.getByRole('tabpanel', { name: /^All changes/ });
  const proposal = path.join(root, 'openspec', 'changes', 'add-dark-mode', 'proposal.md');
  const original = fs.readFileSync(proposal, 'utf8');
  const rename = (title: string) => fs.writeFileSync(proposal, original.replace(/^# .+$/m, `# ${title}`));
  const overview = new RegExp(`/api/scopes/${scope.id}/openspec$`);
  let pause: Promise<void> | undefined;
  await page.route(overview, async (route) => { await pause; await route.continue(); });
  async function whileOverviewWaits(act: () => Promise<void>) {
    const gate = Promise.withResolvers<void>();
    pause = gate.promise;
    try {
      await act();
    } finally {
      pause = undefined;
      gate.resolve();
    }
  }

  await expect(board.getByRole('button', { name: /Add a dark mode/ })).toBeVisible();
  await showOverview(page);
  await whileOverviewWaits(async () => {
    rename('New title while away');
    await tab.click();
    await expect(board.getByText('Loading the changes…')).toBeVisible();
    await expect(board.getByRole('button', { name: /Add a dark mode/ })).toHaveCount(0);
  });
  await expect(board.getByRole('button', { name: /New title while away/ })).toBeVisible();
  await expect(board.getByRole('region', { name: 'Ready for the next step' })).toBeVisible();

  await whileOverviewWaits(async () => {
    rename('New title during a refresh');
    await expect(board.getByText('Updating…')).toBeVisible();
    await expect(board.getByRole('button', { name: /New title while away/ })).toBeVisible();
  });
  await expect(board.getByRole('button', { name: /New title during a refresh/ })).toBeVisible();
  await expect(board.getByText('Updating…')).toHaveCount(0);
});

test('a check picked in Next steps starts a Checks session, not a stage prompt', async ({ page }, testInfo) => {
  const root = path.join(path.dirname(workspace), `next-check-store-${testInfo.retry}`);
  fs.cpSync(fixture, root, { recursive: true });
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: root });
  // The mock proposes steps for a change "demo" this store does not have: only what the click asks for matters here.
  const asked: unknown[] = [];
  await page.route(`**/api/scopes/${scope.id}/openspec/changes/demo/checks`, async (route) => {
    asked.push(route.request().postDataJSON());
    await route.fulfill({ json: { started: [], refused: [{ name: 'Code review', reason: 'Apply has not run' }] } });
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await openScope(page, path.basename(root));
  await newSessionFromRail(page, page.locator('.hz-scope-row', { hasText: path.basename(root) }).first().locator('.hz-scope-new'));
  await page.getByRole('textbox', { name: 'Message' }).fill('[next-spec] what now?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const steps = page.locator('.hl-next');
  await expect(steps).toBeVisible({ timeout: 30_000 });
  await steps.getByRole('button', { name: /Code review/ }).click();
  await steps.getByRole('button', { name: /Run selected \(1\)/ }).click();
  await expect(page.getByText('Apply has not run')).toBeVisible();
  expect(asked).toEqual([{ names: ['Code review'] }]);
});

test('the OpenSpec Overview shows a custom stage, the cost per step and the answered questions of a change', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  // A retry gets a fresh store folder and scope, so checks that already ran stay "never run".
  const storeDir = path.join(path.dirname(workspace), `openspec-extras-store-${testInfo.retry}`);
  fs.rmSync(storeDir, { recursive: true, force: true });
  fs.cpSync(fixture, storeDir, { recursive: true });
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: storeDir });
  const base = `/api/scopes/${scope.id}/openspec`;
  await api('PUT', '/api/openspec/config', {
    customStages: [{ name: 'Lint check', step: 'Apply', task: 'Lint the code of {change}.', check: true, icon: '🧹' }],
  });
  // The Checks row shows once Apply has run (12d2e19), and Apply needs the change's code repo picked (5024747).
  await pickCodeRepo(scope.id, 'harden-auth', storeDir);
  await finishApply(scope.id, 'harden-auth');

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, path.basename(storeDir));
  const panel = openspecPanel(page);
  await pickChange(page, 'harden-auth');

  // The custom stage is a check of the Checks strip (in the Apply step's panel), not an action of the step's own list.
  await panel.getByRole('button', { name: /^Apply:/ }).click();
  const applyActions = panel.locator('.cg-zoom.cg-inline .cg-actions, .cg-zoom.cg-inline .cg-waiting');
  await expect(applyActions).toBeVisible();
  await expect(applyActions.getByRole('button', { name: /Update change/ })).toHaveCount(0);
  await expect(applyActions.getByRole('button', { name: /Lint check/ })).toHaveCount(0);
  const checks = panel.getByRole('group', { name: 'Checks of the code' });
  const lint = checks.locator('.ws-run-bubble', { hasText: 'Lint check' });
  // The strip waits for the engine to read the code repo, which can take a while on a busy machine.
  await expect(lint.locator('.ws-run-badge')).toHaveAttribute('data-run', 'never', { timeout: 60_000 });
  // Update change belongs to the Update Specs dot's own panel, not to Apply's.
  await panel.getByRole('button', { name: /^Update Specs:/ }).click();
  const specsActions = panel.locator('.cg-zoom.cg-inline .cg-actions, .cg-zoom.cg-inline .cg-waiting');
  await expect(specsActions.getByRole('button', { name: /Update change/ })).toBeVisible();
  await expect(specsActions.getByRole('button', { name: /Lint check/ })).toHaveCount(0);
  // The other steps' panels list their other actions inline (what OpenSpec progress had in its ⋯ menus).
  await panel.getByRole('button', { name: /^Propose:/ }).click();
  await expect(panel.locator('.cg-zoom.cg-inline .cg-zoom-body').getByRole('button', { name: /Summary/ })).toBeVisible();
  await panel.getByRole('button', { name: /^Archive:/ }).click();
  await expect(panel.locator('.cg-zoom.cg-inline .cg-zoom-body').getByRole('button', { name: /Quick archive/ })).toBeDisabled();
  // The Apply panel holds the Checks strip; picking its dot again brings it back under the drawing.
  await panel.getByRole('button', { name: /^Apply:/ }).click();

  // Run only the custom check: what never ran starts ticked (the strip offers what is due), so the other due checks
  // (E2E Validation, and the merged Code Review/Code quality row) are dropped and the custom one is the only ticked one.
  await expect(lint).toHaveAttribute('aria-pressed', 'true');
  const validation = checks.locator('.ws-run-bubble', { hasText: 'E2E Validation' });
  await expect(validation).toHaveAttribute('aria-pressed', 'true');
  await validation.click();
  await expect(validation).toHaveAttribute('aria-pressed', 'false');
  const merged = checks.locator('.ws-run-bubble', { hasText: 'Code Review' });
  await merged.click();
  await expect(merged).toHaveAttribute('aria-pressed', 'false');
  const sonar = checks.locator('.ws-run-bubble', { hasText: 'SonarQube' });
  await sonar.click();
  await expect(sonar).toHaveAttribute('aria-pressed', 'false');
  await expect(checks.getByRole('button', { name: /^Run 1 check/ })).toBeVisible();
  await checks.getByRole('button', { name: /^Run 1 check/ }).click();
  await expect(page.getByRole('heading', { name: 'Lint check', exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('textbox', { name: 'Message' }).fill('[ask] Which linter?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const card = page.locator('.hl-ask');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await page.getByRole('radio', { name: /The focused change/ }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(card).toContainText('The focused change');

  // Retro still logs the session answer. Progress has no Q&A until Clarify records a pair.
  await openView(page, 'Retro');
  const log = page.getByRole('region', { name: 'Questions and decisions' });
  await expect(log.getByRole('group', { name: 'Apply questions' })).toContainText('Which approach should I take for the change?', { timeout: 30_000 });
  await expect(log).toContainText('The focused change (recommended)');
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Sessions' }).click();
  await showGraph(page);
  await expect(panel.getByRole('button', { name: /^Propose:/ })).toBeVisible();
  await expect(panel.locator('.ws-qa-bubble')).toHaveCount(0);

  const detail = await api<ChangeDetail>('GET', `${base}/changes/harden-auth`);
  const clarify = detail.documents.find((doc) => doc.name === 'clarify.md')!;
  await api('PUT', `${base}/file`, {
    path: clarify.path,
    etag: clarify.etag,
    text: `${clarify.text}\n## Clarifying Q&A\n\n**Q1:** Which packages should be finalized?\n**A1:** Only selected packages.\n\n**Q2:** Who approves?\n**A2:**\n\n## Open decisions\n\nNot part of the Q&A.\n`,
  });
  // The Overview shows Clarify's count beside the change title at rest, as OpenSpec progress had it on its Propose row.
  const questions = panel.getByRole('button', { name: 'Clarify questions and answers (1)' });
  await expect(panel.locator('.ws-qa-bubble')).toHaveCount(1);
  await questions.press('Enter');
  const qa = page.getByRole('dialog', { name: 'Clarify questions and answers' });
  await expect(qa.getByRole('listitem')).toHaveCount(1);
  await expect(qa.locator('.ws-qa-q')).toHaveText('Which packages should be finalized?');
  await expect(qa.locator('.ws-qa-answer')).toHaveText('Only selected packages.');
  await page.keyboard.press('Escape');
  await expect(qa).toHaveCount(0);
  // Credits are tracked but no longer a tab or a stage-list cost.
  await expect(panel.locator('.os-stage .os-cost')).toHaveCount(0);
  await expect(panel.getByRole('tab', { name: /Credits/ })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Credits' })).toHaveCount(0);
  await api('PUT', '/api/openspec/config', { customStages: [] });
});
