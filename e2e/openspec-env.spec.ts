import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 5.2 and 5.5 in the Sessions-tab OpenSpec panel: the change's local
 * environment (a running service with Stop, from env.json), its code-review
 * documents (opened in an overlay), and the review comments of its pull
 * request (the fake gh's #5) with a read-only triage session.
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
  await expect(page.locator('.hz-id h2').first()).toHaveText(name);
}

/** A tab of the OpenSpec side panel (Change, Code, Sessions, Store). */
async function panelTab(page: Page, name: 'Change' | 'Code' | 'Sessions' | 'Store'): Promise<void> {
  const tab = page.getByRole('complementary', { name: 'OpenSpec' }).getByRole('tablist', { name: 'OpenSpec panel' }).getByRole('tab', { name: new RegExp(`^${name}`) });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

test('the panel shows the change\'s local env with Stop, its code review in an overlay, and its PR comments with Triage', async ({ page }) => {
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
  fs.writeFileSync(path.join(envDir, 'RUNBOOK.md'), '# Runbook\n\nStart the api with `node server.cjs`.\n');
  const node = `"${process.execPath}"`;
  fs.writeFileSync(path.join(envDir, 'check-ft-ui.cjs'), "console.log('https://ft.example.com/api');\n");
  fs.writeFileSync(path.join(envDir, 'env.json'), JSON.stringify({
    services: [
      { name: 'api', repo: 'acme/specs', port, health: `http://127.0.0.1:${port}/`, start: { command: `${node} server.cjs` }, stop: { command: `${node} stop.cjs` } },
      { name: 'ft-api', remote: true, url: 'https://ft.example.com/api', namespace: 'ft', deployment: 'api' },
    ],
    // A cluster setting the app reads itself with its check script (the recorded state is the opposite on purpose).
    links: [{ from: 'ft-ui', to: 'ft-api', type: 'configmap', namespace: 'ft', configmap: 'ui', key: 'API', value: 'https://ft.example.com/api', unlinkValue: 'https://dev.example.com/api', state: 'unlinked', check: 'check-ft-ui.cjs' }],
  }));
  // A code review Code review wrote for the store.
  const { folder } = await api<{ folder: string }>('GET', `${changeBase}/reviews`);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'openspec-env-store.md'), '# Code review of harden-auth\n\nNo blocking findings.\n\nVERDICT: APPROVE\n');

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await openScope(page, 'openspec-env-store');
  const panel = page.getByRole('complementary', { name: 'OpenSpec' });
  await panel.getByRole('combobox', { name: 'Change' }).selectOption('harden-auth');

  // Local env: Start the service from the panel's Code tab; once it answers it shows running with Stop.
  await panelTab(page, 'Code');
  const envSection = panel.getByRole('region', { name: 'Local env' });
  const row = envSection.locator('.os-env-svc', { hasText: 'api' });
  await expect(row.locator('.os-env-state')).toHaveText('stopped', { timeout: 30_000 });
  await envSection.getByRole('button', { name: 'Start api' }).click();
  await expect(row.locator('.os-env-state')).toHaveText('running', { timeout: 60_000 });
  servicePid = Number(fs.readFileSync(path.join(envDir, 'server.pid'), 'utf8'));
  await expect(envSection.getByRole('button', { name: 'Stop api' })).toBeVisible();
  await envSection.getByRole('button', { name: /Runbook/ }).click();
  const runbook = page.getByRole('dialog', { name: 'RUNBOOK.md' });
  await expect(runbook).toContainText('Start the api with');
  await runbook.getByRole('button', { name: 'Close' }).click();
  await envSection.getByRole('button', { name: 'Stop api' }).click();
  await expect(row.locator('.os-env-state')).toHaveText('stopped', { timeout: 30_000 });
  await expect(envSection.getByRole('button', { name: 'Start api' })).toBeVisible();

  // Feature env tab: the cluster link is read live by its check script (the recorded state said "not linked").
  await envSection.getByRole('tab', { name: /Feature env/ }).click();
  const cluster = envSection.locator('.os-env-link', { hasText: 'ft-ui → ft-api' });
  await expect(cluster.locator('.os-env-chip')).toHaveText('live', { timeout: 45_000 });
  await expect(cluster.locator('.os-env-state')).toHaveText('linked');
  await expect(envSection.locator('.os-env-svc', { hasText: 'ft-api' })).toBeVisible();
  await envSection.getByRole('tab', { name: /Local/ }).click();
  // Code reviews: the document opens in an overlay, rendered.
  const reviews = panel.getByRole('region', { name: 'Code reviews' });
  await reviews.getByRole('button', { name: /openspec-env-store/ }).click();
  const overlay = page.getByRole('dialog', { name: 'openspec-env-store.md' });
  await expect(overlay.getByRole('heading', { name: 'Code review of harden-auth' })).toBeVisible();
  await expect(overlay).toContainText('VERDICT: APPROVE');
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);

  // PR comments: the open ones of #5 (the resolved thread is not counted), and Triage starts the read-only session.
  const comments = panel.getByRole('region', { name: 'PR comments' });
  await expect(comments.getByRole('button', { name: 'Pull request #5, open' })).toBeVisible({ timeout: 30_000 });
  await comments.getByRole('button', { name: '2 open' }).click();
  await expect(comments.locator('.os-prc-item')).toHaveCount(2);
  await expect(comments.locator('.os-prc-item').first()).toContainText('Please rename b to something clearer');
  await comments.getByRole('button', { name: 'Triage the comments of this folder' }).click();
  await expect(page.locator('.hl-session-title')).toHaveText('Triage PR #5 · harden-auth', { timeout: 30_000 });
  await expect(page.getByText(/Triage the review comments of pull request #5/).first()).toBeVisible({ timeout: 30_000 });
});
