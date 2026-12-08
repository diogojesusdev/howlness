import { defineConfig } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const runDir = path.join(root, '.e2e-runs', `${Date.now()}`);
const workspace = path.join(runDir, 'workspace');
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
const enginePort = 18_800 + Math.floor(Math.random() * 400);
const uiPort = enginePort + 1;
const token = 'e2e-token';
process.env.E2E_ENGINE_PORT = String(enginePort);

export default defineConfig({
  testDir: path.join(root, 'e2e'),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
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
        HOWLNESS_DATA_DIR: path.join(runDir, 'data'),
      },
      reuseExistingServer: false,
      timeout: 90_000,
    },
    {
      command: `node "${vite}" --port ${uiPort} --strictPort --bypass-lock`,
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
