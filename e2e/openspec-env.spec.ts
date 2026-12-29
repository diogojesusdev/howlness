import { execFileSync } from 'node:child_process';
import { pickChange } from './change-picker';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { FeatureLinkResult, LocalEnvStatus } from '@howlness/protocol';

/**
 * Phase 5.2 and 5.5 in the OpenSpec Overview column's Code row, grouped by repo:
 * the change's environment (a service of the repo with Start / Stop, from
 * env.json; what matches no repo under Other services) and the open review
 * comments of the repo's pull request (the fake gh's #5) as one compact line
 * with a read-only triage session.
 */
const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'engine', 'test', 'fixtures', 'openspec', 'tdd-store');
const storeDir = path.join(path.dirname(workspace), 'openspec-env-store');
let servicePid: number | null = null;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: TOKEN });
});

test.afterAll(() => {
  if (servicePid) {
    try {
      process.kill(servicePid);
    } catch {
      // stopped by the test
    }
  }
});

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`${ENGINE}${url}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url} → ${response.status}: ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function openScope(page: Page, name: string): Promise<void> {
  const scope = page.locator('.hz-scope', { hasText: name }).first();
  await expect(scope).toBeVisible({ timeout: 20_000 });
  await scope.click();
  await expect(page.locator('h2.hz-name')).toHaveText(name);
}

test('the Code row lists env services and PR comments, hiding Other services until a code repo is picked', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  // The store is its own code repo, on the change's branch, with a GitHub remote (the fake gh has PR #5 for it).
  const git = (args: string[]) => execFileSync('git', ['-C', storeDir, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { stdio: 'pipe' });
  if (!fs.existsSync(storeDir)) {
    fs.cpSync(fixture, storeDir, { recursive: true });
    git(['init', '-q', '-b', 'feat/harden-auth']);
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'start']);
    git(['remote', 'add', 'origin', 'https://h.example/acme/specs.git']);
  }
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: storeDir });
  const changeBase = `/api/scopes/${scope.id}/openspec/changes/harden-auth`;
  // A retry runs on the same engine, where the previous attempt left the change's code repos picked: start from none,
  // so every attempt walks the same path (the store folder is its own checkout, so "no code repo" is what it says).
  await api('PUT', `${changeBase}/repos`, { repos: [] });

  // The Local env stage would write these; the test writes a one-service env.json with a tiny server.
  const { dir: envDir } = await api<{ dir: string }>('GET', `${changeBase}/env`);
  const port = await freePort();
  fs.mkdirSync(envDir, { recursive: true });
  fs.writeFileSync(path.join(envDir, 'server.cjs'), [
    "require('node:fs').writeFileSync('server.pid', String(process.pid));",
    `require('node:http').createServer((req, res) => res.end('ok')).listen(${port}, '127.0.0.1');`,
  ].join('\n'));
  fs.writeFileSync(path.join(envDir, 'stop.cjs'), "process.kill(Number(require('node:fs').readFileSync('server.pid', 'utf8')));\n");
  fs.mkdirSync(path.join(envDir, 'runbooks'), { recursive: true });
  fs.writeFileSync(path.join(envDir, 'runbooks', 'acme-specs.local.md'), '# Runbook\n\nStart the api with `node server.cjs`.\n');
  const node = `"${process.execPath}"`;
  fs.writeFileSync(path.join(envDir, 'check-ft-ui.cjs'), "require('node:fs').writeFileSync('legacy-check-ran', 'yes');\n");
  fs.writeFileSync(path.join(envDir, 'env.json'), JSON.stringify({
    services: [
      { name: 'api', repo: 'acme/specs', port, health: `http://127.0.0.1:${port}/`, start: { command: `${node} server.cjs` }, stop: { command: `${node} stop.cjs` } },
      { name: 'unmatched-local' },
      { name: 'ft-api', remote: true, namespace: 'feature-test', deployment: 'api-harden-auth' },
    ],
    links: [{ from: 'ft-ui', to: 'ft-api', type: 'configmap', namespace: 'feature-test', configmap: 'ui-harden-auth',
      restart: 'deployment/ui-harden-auth', key: 'API', value: 'https://api.harden-auth.test', unlinkValue: 'https://api.dev.test',
      state: 'unlinked', check: 'check-ft-ui.cjs' }],
  }));

  const target = { context: 'feature-test', namespace: 'feature-test', configmap: 'ui-harden-auth', key: 'API',
    deployment: 'ui-harden-auth', value: 'https://api.harden-auth.test', unlinkValue: 'https://api.dev.test' };
  let approval: string | null = null;
  let result: FeatureLinkResult | null = null;
  let finishLink!: () => void;
  const applying = new Promise<void>((resolve) => { finishLink = resolve; });
  const actions: string[] = [];
  await page.route(`**${changeBase}/env`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    // The panel polls this while it is open, and the test's last navigation cancels one: a poll the page dropped is the
    // request's end, not a failure (Playwright reports a disposed response as an error outside any test).
    const response = await route.fetch().catch(() => null);
    const status = response ? await response.json().catch(() => null) as LocalEnvStatus | null : null;
    if (!status) {
      await route.abort().catch(() => undefined);
      return;
    }
    const link = status.links.find((item) => item.type === 'configmap');
    if (link) {
      link.cluster = { approval, blocked: null, result };
      if (result) link.status = result.config;
    }
    // `response` was checked above; the route takes it as the base for the patched JSON.
    await route.fulfill({ response: response!, json: status }).catch(() => undefined);
  });
  await page.route(`**${changeBase}/env/cluster-link`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const input = route.request().postDataJSON();
    actions.push(input.action);
    expect(input).toMatchObject({ link: 0, from: 'ft-ui', to: 'ft-api' });
    if (input.action === 'contexts') return route.fulfill({ json: [target.context] });
    if (input.action === 'review') {
      expect(input.context).toBe(target.context);
      return route.fulfill({ json: { confirmation: 'review', target, apiServer: 'https://cluster.feature.test/' } });
    }
    if (input.action === 'approve') {
      expect(input.confirmation).toBe('review');
      approval = 'approved-1';
      result = { outcome: 'approved', config: 'unlinked', rollout: 'not-started', message: 'Target approved.', at: new Date().toISOString() };
    } else if (input.action === 'link') {
      expect(input.approval).toBe('approved-1');
      await applying;
      approval = 'approved-2';
      result = { outcome: 'verified', config: 'linked', rollout: 'ready', message: 'ConfigMap and matching deployment rollout verified. Runtime routing was not checked.', at: new Date().toISOString() };
    } else if (input.action === 'unlink') {
      expect(input.approval).toBe('approved-2');
      approval = 'approved-3';
      result = { outcome: 'rolled-back', config: 'linked', rollout: 'ready', message: 'Rollout failed; the prior ConfigMap value and rollback rollout were verified. Runtime routing was not checked.', at: new Date().toISOString() };
    }
    return route.fulfill({ json: result });
  });

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-env-store');
  // The OpenSpec Overview is the side panel's one OpenSpec tab (the progress column is hidden); it shows both
  // environments of a repo at once, where the progress column had a Local env / K8s env switch.
  const panel = page.getByRole('group', { name: 'Side panels' }).getByRole('tabpanel', { name: 'OpenSpec Overview' });
  await pickChange(page, 'harden-auth');
  await expect(panel).toContainText('Harden authentication');

  // The api service belongs to this folder's repo (acme/specs): it is listed under that repo, with Start and Stop.
  const repos = panel.getByRole('region', { name: 'Repos' });
  const services = repos.getByRole('list', { name: 'Environment' });
  const row = services.locator('[data-service="api"]');
  // Start and Stop are the row's icon buttons, labelled by what they run (EnvLines).
  const start = row.getByRole('button', { name: /^Run its start command/ });
  const stop = row.getByRole('button', { name: /^(Run its stop command|Stop what listens on port)/ });
  // The row's own state attribute, not just a button: a service shows Stop while it is still starting (EnvLines), so the
  // button alone does not say the server is up and has written its pid file.
  await expect(row).toHaveAttribute('data-status', 'stopped', { timeout: 30_000 });
  await expect(start).toBeVisible();
  // Start asks before it runs a command from env.json (an agent may have written it): the popover shows the command,
  // and its Start button runs it.
  await start.click();
  const startPop = page.getByRole('group', { name: 'Run its start command from env.json, in the background' });
  await expect(startPop.locator('.os-run-row[data-service="api"] .os-run-cmd')).toContainText('server.cjs');
  await startPop.locator('.os-run-row[data-service="api"]').getByRole('button', { name: 'Start', exact: true }).click();
  await expect(row).toHaveAttribute('data-status', 'running', { timeout: 60_000 });
  servicePid = Number(fs.readFileSync(path.join(envDir, 'server.pid'), 'utf8'));
  const envBar = panel.getByRole('region', { name: 'Environment', exact: true });
  const other = envBar.getByRole('list', { name: 'Other services' });
  await expect(repos).toContainText('No code repo picked yet');
  await expect(other).toHaveCount(0);
  await panel.getByRole('region', { name: 'Code', exact: true }).screenshot({ path: testInfo.outputPath('env-no-code-repos.png') });
  await repos.getByRole('button', { name: 'Local env runbook of this folder' }).click();
  const runbook = page.getByRole('dialog', { name: 'Local env runbook · acme/specs' });
  await expect(runbook.getByRole('textbox')).toContainText('Start the api with');
  await runbook.getByRole('button', { name: 'Close' }).click();
  await stop.click();
  await page.getByRole('group', { name: /^(Run its stop command|Stop what listens on port)/ }).locator('.os-run-row[data-service="api"]').getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(row).toHaveAttribute('data-status', 'stopped', { timeout: 30_000 });
  await expect(start).toBeVisible();

  await expect(other).toHaveCount(0);

  // Once there is a code repo, unmatched services and links appear under Other services again.
  const codeDir = path.join(path.dirname(workspace), 'env-code-repo');
  fs.mkdirSync(codeDir, { recursive: true });
  await api('PUT', `${changeBase}/repos`, { repos: [{ kind: 'folder', path: codeDir }] });
  const cluster = other.locator('.os-env-link', { hasText: 'ft-ui → ft-api' });
  const browserErrors: string[] = [];
  const captureError = (error: Error) => browserErrors.push(error.message);
  page.on('pageerror', captureError);
  // Unreviewed, the cluster link's one button is the security gate (LinkAction): pressing it asks to review the target.
  const reviewButton = cluster.getByRole('button', { name: 'Review the cluster target before linking ft-ui to ft-api' });
  await expect(reviewButton).toBeVisible({ timeout: 45_000 });
  await reviewButton.click();
  const review = page.getByRole('dialog', { name: 'Review cluster target' });
  await expect(review.getByRole('button', { name: 'feature-test', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(review).toBeHidden();
  await expect(reviewButton).toBeFocused();
  await reviewButton.click();
  await review.getByRole('button', { name: 'feature-test', exact: true }).click();
  for (const value of [target.configmap, target.deployment, target.value, target.unlinkValue]) await expect(review).toContainText(value);
  await review.screenshot({ path: testInfo.outputPath('env-cluster-approval.png') });
  await review.getByRole('button', { name: 'Approve target' }).click();
  await expect(review).toBeHidden();
  // Approved, the same button switches the setting like a file link's.
  const linkButton = cluster.getByRole('button', { name: 'Link ft-ui to ft-api', exact: true });
  await linkButton.click();
  await expect(cluster.getByRole('status')).toContainText('waiting for any rollout');
  await cluster.screenshot({ path: testInfo.outputPath('env-cluster-applying.png') });
  finishLink();
  await expect(cluster.getByRole('status')).toContainText('Rollout verified');
  await cluster.screenshot({ path: testInfo.outputPath('env-cluster-verified.png') });
  await cluster.getByRole('button', { name: 'Unlink ft-ui from ft-api', exact: true }).click();
  // Unlinking asks first, in the row's own popover: it names the value it writes back and the restart, and confirms there.
  const unlinkPanel = page.getByRole('dialog', { name: 'Unlink this setting' });
  await expect(unlinkPanel).toContainText(`back to ${target.unlinkValue}`);
  await expect(unlinkPanel).toContainText(`restarts deployment ${target.deployment}`);
  await unlinkPanel.getByRole('button', { name: 'Unlink', exact: true }).click();
  await expect(cluster.getByRole('status')).toContainText('Rolled back');
  // The config is still linked after the rollback, so its one action button offers Unlink again (LinkAction).
  await expect(cluster.getByRole('button', { name: 'Unlink ft-ui from ft-api', exact: true })).toBeVisible();
  await cluster.screenshot({ path: testInfo.outputPath('env-cluster-rollback.png') });
  page.off('pageerror', captureError);
  expect(browserErrors).toEqual([]);
  expect(actions).toEqual(['contexts', 'contexts', 'review', 'approve', 'link', 'unlink']);
  expect(fs.existsSync(path.join(envDir, 'legacy-check-ran'))).toBe(false);
  await expect(other.locator('[data-service="ft-api"]')).toBeVisible();
  await expect(other.locator('[data-service="unmatched-local"]')).toBeVisible();
  await panel.getByRole('region', { name: 'Code', exact: true }).screenshot({ path: testInfo.outputPath('env-code-repo-picked.png') });
  await api('PUT', `${changeBase}/repos`, { repos: [] });
  await expect(repos).toContainText('No code repo picked yet');
  await expect(other).toHaveCount(0);

  // No Code reviews list in the column any more.
  await expect(panel.getByRole('region', { name: 'Code reviews' })).toHaveCount(0);

  // A code repo's `2 open` opens the same triage dialog as Triage, and neither launches a session by itself; the specs
  // store's own line (below) keeps the read-only list.
  const ghDir = path.join(path.dirname(workspace), 'env-code-repo-gh');
  if (!fs.existsSync(ghDir)) {
    fs.mkdirSync(ghDir, { recursive: true });
    fs.writeFileSync(path.join(ghDir, 'README.md'), '# widgets\n');
    const codeGit = (args: string[]) => execFileSync('git', ['-C', ghDir, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { stdio: 'pipe' });
    codeGit(['init', '-q', '-b', 'feat/harden-auth']);
    codeGit(['add', '-A']);
    codeGit(['commit', '-q', '-m', 'start']);
    codeGit(['remote', 'add', 'origin', 'https://h.example/acme/widgets.git']);
  }
  await api('PUT', `${changeBase}/repos`, { repos: [{ kind: 'folder', path: ghDir }] });
  // The code repo's lane is the second one in the graph: its PR step opens the step detail with the pull request line.
  const prSteps = panel.getByRole('button', { name: /^PR: open/ });
  await expect(prSteps).toHaveCount(2, { timeout: 45_000 });
  await prSteps.last().click();
  const codeLine = panel.getByRole('group', { name: 'Pull request of widgets' });
  const sessionsBefore = (await api<{ sessions: unknown[] }>('GET', `/api/scopes/${scope.id}/sessions`)).sessions.length;
  await expect(codeLine.getByRole('button', { name: /2 open/ })).toBeVisible({ timeout: 45_000 });
  const triageDialog = page.getByRole('dialog', { name: /Triage the comments of/ });
  const triageDialogs: string[] = [];
  for (const trigger of [codeLine.getByRole('button', { name: /2 open/ }), codeLine.getByRole('button', { name: /^Triage the comments of/ })]) {
    await trigger.click();
    await expect(triageDialog).toBeVisible();
    await expect(triageDialog).toContainText('2 of 2 comments selected');
    await expect(triageDialog.getByRole('button', { name: /^Triage 2 comments$/ })).toBeVisible();
    triageDialogs.push((await triageDialog.innerText()).replace(/\s+/g, ' '));
    await page.keyboard.press('Escape');
    await expect(triageDialog).toHaveCount(0);
  }
  expect(triageDialogs[0]).toBe(triageDialogs[1]);
  expect((await api<{ sessions: unknown[] }>('GET', `/api/scopes/${scope.id}/sessions`)).sessions.length).toBe(sessionsBefore);
  await api('PUT', `${changeBase}/repos`, { repos: [] });
  await expect(repos).toContainText('No code repo picked yet');

  // The pull request (#5) has open comments: one compact line under its repo (the resolved thread is not counted), and Triage.
  const prLine = repos.getByRole('group', { name: 'Pull request of this folder' });
  // The count opens every comment in a modal (48d9ee7): the two open ones first, the resolved one dimmed.
  await prLine.getByRole('button', { name: /2 open/ }).click();
  const all = page.getByRole('dialog', { name: 'Review comments of this folder' });
  await expect(all.locator('.pcm-item:not(.dim)')).toHaveCount(2);
  await expect(all.locator('.pcm-item').first()).toContainText('Please rename b to something clearer');
  await all.getByRole('button', { name: 'Close' }).first().click();
  await expect(all).toHaveCount(0);
  await prLine.getByRole('button', { name: 'Triage the comments of this folder' }).click();
  // Triage opens the picker: the open comments are picked, and the picked ones go to the session.
  const picker = page.getByRole('dialog', { name: /Triage the comments of/ });
  await expect(picker.getByRole('heading', { name: /Open/ })).toBeVisible();
  await expect(picker).toContainText('2 of 2 comments selected');
  await picker.getByRole('button', { name: /^Triage 2 comments$/ }).click();
  // The session opens tagged with the change; a stage session's one-line header names the stage, and the tag it carries
  // names the change (its title, "Triage PR #5", is the session's name in the rail).
  const triageHead = page.getByRole('group', { name: 'PR triage · harden-auth' });
  await expect(triageHead.getByRole('heading', { name: 'PR triage', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Triage the review comments of pull request #5/).first()).toBeVisible({ timeout: 30_000 });
});
