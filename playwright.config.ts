import { defineConfig } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
// scripts/chat-suite.mjs picks the run folder (outside a synced folder when it has to); a bare `playwright test` uses
// one in the checkout.
const runDir = process.env.E2E_RUN_DIR ?? path.join(root, '.e2e-runs', `${Date.now()}`);
const workspace = process.env.E2E_WORKSPACE ?? path.join(runDir, 'workspace');
fs.mkdirSync(workspace, { recursive: true });
fs.writeFileSync(path.join(workspace, 'README.md'), '# e2e workspace\n');

// The tests read these two so they can seed a scope over the engine API.
process.env.E2E_WORKSPACE = workspace;

const node = process.execPath;
const nodeDir = path.dirname(node);
const pathWithNode = `${nodeDir}${path.delimiter}${process.env.PATH ?? ''}`;
const tsx = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const engineEntry = process.env.HOWLNESS_ENGINE_ENTRY;
const engineCommand = engineEntry
  ? `node "${engineEntry}"`
  : `node "${tsx}" "${path.join(root, 'apps', 'engine', 'src', 'main.ts')}"`;
const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
// Ports are chosen once by scripts/test.mjs and passed in: this config is
// evaluated again in every worker, so generating them here would desync tests
// from the servers the runner started.
const enginePort = Number(process.env.E2E_ENGINE_PORT ?? 8796);
const uiPort = Number(process.env.E2E_UI_PORT ?? 1421);
const token = 'e2e-token';

export default defineConfig({
  testDir: path.join(root, 'e2e'),
  fullyParallel: false,
  workers: 1,
  retries: 1,
  timeout: 90_000,
  expect: { timeout: 25_000 },
  // CI uses 'line', which prints each failure's error the moment the test fails: with 'list' the details only come in
  // the summary at the end, and a run cut off by the job's time limit never reaches it.
  reporter: process.env.CI ? [['line']] : [['list']],
  outputDir: path.join(runDir, 'artifacts'),
  use: {
    baseURL: `http://127.0.0.1:${uiPort}`,
    channel: 'chrome',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: engineCommand,
      cwd: root,
      url: `http://127.0.0.1:${enginePort}/api/health?token=${token}`,
      env: {
        ...process.env,
        PATH: pathWithNode,
        HOWLNESS_FAKE_MODEL: '1',
        HOWLNESS_PORT: String(enginePort),
        HOWLNESS_TOKEN: token,
        HOWLNESS_DATA_DIR: process.env.E2E_DATA_DIR ?? path.join(runDir, 'data'),
        HOWLNESS_SHIPPED_HOOKS: 'off',
        // A fake gh CLI: no test reaches GitHub. The Reviews spec moves the head through this file.
        HOWLNESS_GH_STUB: path.join(root, 'apps', 'engine', 'test', 'helpers', 'fake-gh.mjs'),
        FAKE_GH_HEAD_FILE: path.join(path.dirname(workspace), 'fake-gh-head.txt'),
      },
      reuseExistingServer: false,
      timeout: 90_000,
    },
    {
      command: `node "${vite}" --port ${uiPort} --strictPort --bypass-lock --host 127.0.0.1`,
      cwd: path.join(root, 'apps', 'desktop'),
      url: `http://127.0.0.1:${uiPort}`,
      env: {
        ...process.env,
        PATH: pathWithNode,
        VITE_ENGINE_PORT: String(enginePort),
        VITE_ENGINE_TOKEN: token,
      },
      reuseExistingServer: false,
      timeout: 90_000,
    },
  ],
});
