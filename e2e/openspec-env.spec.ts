import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { pickChange } from './change-picker';

/**
 * Phase 5.2 and 5.5 in the OpenSpec progress column's Code row, grouped by repo:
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
  fs.writeFileSync(path.join(envDir, 'runbooks', 'acme-specs.md'), '# Runbook\n\nStart the api with `node server.cjs`.\n');
  const node = `"${process.execPath}"`;
  fs.writeFileSync(path.join(envDir, 'check-ft-ui.cjs'), "console.log('https://ft.example.com/api');\n");
  fs.writeFileSync(path.join(envDir, 'env.json'), JSON.stringify({
    services: [
      { name: 'api', repo: 'acme/specs', port, health: `http://127.0.0.1:${port}/`, start: { command: `${node} server.cjs` }, stop: { command: `${node} stop.cjs` } },
      { name: 'unmatched-local' },
      { name: 'ft-api', remote: true, url: 'https://ft.example.com/api', namespace: 'ft', deployment: 'api' },
    ],
    // A cluster setting the app reads itself with its check script (the recorded state is the opposite on purpose).
    links: [{ from: 'ft-ui', to: 'ft-api', type: 'configmap', namespace: 'ft', configmap: 'ui', key: 'API', value: 'https://ft.example.com/api', unlinkValue: 'https://dev.example.com/api', state: 'unlinked', check: 'check-ft-ui.cjs' }],
  }));

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-env-store');
  const panel = page.getByRole('group', { name: 'Side panels' }).getByRole('region', { name: 'OpenSpec', exact: true });
  await pickChange(page, 'harden-auth');

  // The api service belongs to this folder's repo (acme/specs): it is listed under that repo, with Start and Stop.
  const repos = panel.getByRole('region', { name: 'Repos' });
  const services = repos.getByRole('list', { name: 'Environment' });
  const row = services.locator('[data-service="api"]');
  // Start and Stop are the row's icon buttons, labelled by what they run (EnvLines).
  const start = row.getByRole('button', { name: /^Run its start command/ });
  const stop = row.getByRole('button', { name: /^(Run its stop command|Stop what listens on port)/ });
  await expect(row.locator('.os-env-state')).toHaveText('stopped', { timeout: 30_000 });
  // Start and Stop ask before they run a command from env.json (an agent may have written it): the test says yes.
  const confirms: string[] = [];
  page.on('dialog', (dialog) => { confirms.push(dialog.message()); void dialog.accept(); });
  await start.click();
  await expect(row.locator('.os-env-state')).toHaveText('running', { timeout: 60_000 });
  expect(confirms[0]).toContain('server.cjs');
  servicePid = Number(fs.readFileSync(path.join(envDir, 'server.pid'), 'utf8'));
  await expect(stop).toBeVisible();
  const envBar = panel.getByRole('region', { name: 'Environment', exact: true });
  const other = envBar.getByRole('list', { name: 'Other services' });
  await expect(repos).toContainText('No code repo is picked');
  await expect(other).toHaveCount(0);
  await panel.getByRole('region', { name: 'Code', exact: true }).screenshot({ path: testInfo.outputPath('env-no-code-repos.png') });
  await repos.getByRole('button', { name: 'Runbook of this folder' }).click();
  const runbook = page.getByRole('dialog', { name: 'Runbook · acme/specs' });
  await expect(runbook.getByRole('textbox')).toHaveValue(/Start the api with/);
  await runbook.getByRole('button', { name: 'Close' }).click();
  await stop.click();
  await expect(row.locator('.os-env-state')).toHaveText('stopped', { timeout: 30_000 });
  await expect(start).toBeVisible();

  await panel.getByRole('tab', { name: /Feature env/ }).click();
  await expect(other).toHaveCount(0);

  // Once there is a code repo, unmatched services and links appear under Other services again.
  const codeDir = path.join(path.dirname(workspace), 'env-code-repo');
  fs.mkdirSync(codeDir, { recursive: true });
  await api('PUT', `${changeBase}/repos`, { repos: [{ kind: 'folder', path: codeDir }] });
  const cluster = other.locator('.os-env-link', { hasText: 'ft-ui → ft-api' });
  await expect(cluster.locator('.os-env-chip')).toHaveText('live', { timeout: 45_000 });
  await expect(cluster.locator('.os-env-state')).toHaveText('linked');
  await expect(other.locator('[data-service="ft-api"]')).toBeVisible();
  await panel.getByRole('tab', { name: /^Local/ }).click();
  await expect(other.locator('[data-service="unmatched-local"]')).toBeVisible();
  await panel.getByRole('region', { name: 'Code', exact: true }).screenshot({ path: testInfo.outputPath('env-code-repo-picked.png') });
  await api('PUT', `${changeBase}/repos`, { repos: [] });
  await expect(repos).toContainText('No code repo is picked');
  await expect(other).toHaveCount(0);

  // No Code reviews list in the column any more.
  await expect(panel.getByRole('region', { name: 'Code reviews' })).toHaveCount(0);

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
  await expect(page.locator('.hl-session-title')).toHaveText('Triage PR #5', { timeout: 30_000 });
  await expect(page.getByText(/Triage the review comments of pull request #5/).first()).toBeVisible({ timeout: 30_000 });
});
