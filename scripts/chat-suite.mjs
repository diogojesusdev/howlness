/**
 * The engine + UI test suite.
 *
 * - unit:        pure logic, milliseconds
 * - integration: one booted engine with the mock provider
 * - e2e:         Playwright against real Chrome, real engine and Vite
 *
 * Always runs on a Node that satisfies PI (>= 22.19), and keeps every config
 * and temp file it generates in `.test-tmp` so other work in this repository
 * cannot change what these commands run.
 *
 * Usage: node scripts/chat-suite.mjs [unit|unit-engine|unit-ui|unit-scripts|unit-launcher|integration|integration-engine|integration-landing|e2e|all] [...playwright args]
 * The vitest modes (unit-engine, unit-ui, integration-engine, integration-landing) take test files to run instead of all
 * of them, relative to the app (test/x.test.ts, src/lib/x.test.ts ...).
 */
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTestEngine, bundlePath } from './build-test-engine.mjs';
import { pinnedNodePath } from './lib/pinned-node.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2] ?? 'unit';
const passthrough = process.argv.slice(3);
const minimum = [22, 19, 0];

const parseVersion = (text) => {
  const match = /v?(\d+)\.(\d+)\.(\d+)/.exec(String(text).trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
};

const atLeast = (version, min) => {
  for (let index = 0; index < 3; index += 1) {
    if (version[index] > min[index]) return true;
    if (version[index] < min[index]) return false;
  }
  return true;
};

function resolveNode() {
  const candidates = [process.env.HOWLNESS_NODE, pinnedNodePath(root), process.execPath, 'node'].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const parsed = parseVersion(execFileSync(candidate, ['--version'], { encoding: 'utf8', windowsHide: true }));
      if (parsed && atLeast(parsed, minimum)) return candidate;
    } catch {
      // keep looking
    }
  }
  console.error('howlness tests need Node.js 22.19+ (PI). Install it or set HOWLNESS_NODE.');
  process.exit(1);
}

const node = resolveNode();
const vitest = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');
const playwright = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const tempRoot = path.join(root, '.test-tmp');

function run(command, args, cwd = root, extraEnv = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    cwd,
    windowsHide: true,
    env: { ...process.env, HOWLNESS_NODE: node, HOWLNESS_ENGINE_ENTRY: bundlePath, ...extraEnv },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/** A config file unique to this process, so nothing else can modify it first. */
function writeConfig(label, projectRoot, test) {
  fs.mkdirSync(tempRoot, { recursive: true });
  const file = path.join(tempRoot, `${label}-${process.pid}-${Date.now()}.config.mjs`);
  fs.writeFileSync(file, `import { defineConfig } from 'vitest/config';\nexport default defineConfig(${JSON.stringify({ test })});\n`);
  return { file, projectRoot };
}

/**
 * HOWLNESS_TEST_WORKERS caps vitest's workers (the landing runner sets it when several suites share the CPU).
 * `filters` are file paths relative to the project, as vitest takes them.
 */
const workerCap = Number(process.env.HOWLNESS_TEST_WORKERS) > 0 ? Number(process.env.HOWLNESS_TEST_WORKERS) : null;

function vitestProject(label, projectRoot, test, filters = []) {
  const { file } = writeConfig(label, projectRoot, workerCap ? { ...test, maxWorkers: Math.min(workerCap, test.maxWorkers ?? workerCap) } : test);
  run(node, [vitest, 'run', '--root', projectRoot, '--config', file, ...filters], projectRoot);
}

function unitEngine(filters = []) {
  const engineRoot = path.join(root, 'apps', 'engine');
  console.log(`\n▸ engine unit tests · ${node}`);
  vitestProject('unit-engine', engineRoot, {
    // Every unit file by glob: a list written by hand drops new files without a sound.
    include: ['test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/*.integration.test.ts'],
    environment: 'node',
    // Keep the developer's real ~/.copilot out of the run: the engine reads the
    // Copilot CLI's MCP, skills and agents folders, and a real one lands in the
    // assertions. This is the config that actually runs, so the file is listed
    // here as well as in apps/engine/vitest.config.ts.
    setupFiles: ['test/helpers/no-real-home.ts'],
    // 60 s, not vitest's 10: starting a process costs 0.5-1 s on this machine, and a landing runs several suites at
    // once, so a test that spawns git a dozen times or imports the whole engine cold (concurrent-start,
    // prompt-delivery) ran 5x slower than alone and timed out, which sent the landing to the back of the queue.
    // Hooks get the same room: git.test.ts builds its repos in beforeAll. A test that really hangs still ends.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  }, filters);
}

function unitUi(filters = []) {
  const uiRoot = path.join(root, 'apps', 'desktop');
  console.log('\n▸ UI + desktop shell unit tests');
  vitestProject('unit-ui', uiRoot, {
    include: ['src/**/*.test.ts', 'electron/*.test.ts'],
    environment: 'node',
    testTimeout: 10_000,
  }, filters);
}

/** node:test files in a folder, listed by name: Windows shells do not expand globs. */
function nodeTests(dir, pattern) {
  const folder = path.join(root, dir);
  return fs.readdirSync(folder).filter((name) => pattern.test(name)).map((name) => path.join(folder, name));
}

/** The helpers behind scripts/package-npm.mjs (what ships in the howlness-app payload). Seconds. */
function unitScripts() {
  console.log('\n▸ packaging script tests');
  run(node, ['--test', ...nodeTests(path.join('scripts', 'lib'), /\.test\.mjs$/)]);
}

/** The launcher against a local fake registry and a fake Electron. About two and a half minutes. */
function unitLauncher() {
  console.log('\n▸ launcher tests');
  run(node, ['--test', ...nodeTests(path.join('packages', 'launcher', 'test'), /\.test\.mjs$/)]);
}

function unit() {
  unitEngine();
  unitUi();
  unitScripts();
  unitLauncher();
}

async function integration(includeLanding = true, filters = []) {
  await buildTestEngine();
  const engineRoot = path.join(root, 'apps', 'engine');
  console.log(`\n▸ engine integration tests · ${node}`);
  vitestProject('integration', engineRoot, {
    // Every integration file by glob, except the two that drive a real Chrome (ui-browser, ui-agent):
    // those are slow and need a browser, so they run on their own, not in the gate.
    include: ['test/**/*.integration.test.ts'],
    exclude: [
      '**/node_modules/**', '**/ui-browser.integration.test.ts', '**/ui-agent.integration.test.ts',
      ...(includeLanding ? [] : ['test/landing-batch*.integration.test.ts']),
    ],
    environment: 'node',
    // The engine these tests boot inherits this environment, so the same sandbox
    // keeps a real ~/.copilot out of it.
    setupFiles: ['test/helpers/no-real-home.ts'],
    testTimeout: 90_000,
    hookTimeout: 90_000,
    // Each file boots its own engine on a free port with its own data dir, so files do not share state. Four at a
    // time cuts the wall time from the sum of the files to about the longest one. Tests inside a file run one by one, so
    // the engine tests are split over the engine*.integration files.
    fileParallelism: true,
    maxWorkers: 4,
  }, filters);
}

function integrationLanding(filters = []) {
  vitestProject('integration-landing', path.join(root, 'apps', 'engine'), {
    include: ['test/landing-batch*.integration.test.ts'],
    environment: 'node',
    testTimeout: 90_000,
    hookTimeout: 90_000,
    // The tests drive git and the landing script synchronously, so they only overlap across files. The file is split
    // in three for that: about a third of the wall time.
    fileParallelism: true,
    maxWorkers: 3,
  }, filters);
}

async function freePort() {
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

/**
 * Where an e2e run writes its data, profiles and temp files. Normally `.e2e-runs` in the checkout, but not when the
 * checkout lives in a OneDrive folder: a run writes thousands of files, the sync client then spends minutes scanning
 * them, and while it does Vite's config load has taken 76 s and an Electron launch over a minute, which timed tests
 * out. There the runs go under the system temp folder, one folder per checkout. HOWLNESS_E2E_DIR overrides both.
 */
function e2eBaseDir() {
  if (process.env.HOWLNESS_E2E_DIR) return path.resolve(process.env.HOWLNESS_E2E_DIR);
  const synced = [process.env.OneDrive, process.env.OneDriveCommercial, process.env.OneDriveConsumer]
    .filter(Boolean)
    .map((dir) => path.resolve(dir).toLowerCase() + path.sep);
  const inSynced = synced.some((dir) => (root.toLowerCase() + path.sep).startsWith(dir));
  if (!inSynced) return path.join(root, '.e2e-runs');
  return path.join(os.tmpdir(), 'howlness-e2e', path.basename(root));
}

async function e2e() {
  await buildTestEngine();
  // e2e/desktop.spec.ts launches the Electron shell from its built bundle.
  run(node, [path.join(root, 'scripts', 'build-electron.mjs')]);
  console.log(`\n▸ browser E2E · ${node} + system Chrome`);
  const base = e2eBaseDir();
  fs.mkdirSync(base, { recursive: true });
  const runDir = fs.mkdtempSync(path.join(base, 'run-'));
  const tmp = path.join(runDir, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const enginePort = await freePort();
  let uiPort = await freePort();
  while (uiPort === enginePort) uiPort = await freePort();
  // Ports and the workspace are chosen once here: the Playwright config is
  // re-evaluated in every worker, so generating them there would desync workers.
  console.log(`  run folder: ${runDir}`);
  const workspace = path.join(runDir, 'workspace');
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'README.md'), '# e2e workspace\n');
  run(node, [playwright, 'test', ...passthrough], root, {
    TEMP: tmp,
    TMP: tmp,
    TMPDIR: tmp,
    E2E_ENGINE_PORT: String(enginePort),
    E2E_UI_PORT: String(uiPort),
    E2E_WORKSPACE: workspace,
    E2E_DATA_DIR: path.join(runDir, 'data'),
    E2E_RUN_DIR: runDir,
  });
}

if (mode === 'unit') unit();
else if (mode === 'unit-engine') unitEngine(passthrough);
else if (mode === 'unit-ui') unitUi(passthrough);
else if (mode === 'unit-scripts') unitScripts();
else if (mode === 'unit-launcher') unitLauncher();
else if (mode === 'integration') await integration();
else if (mode === 'integration-engine') await integration(false, passthrough);
else if (mode === 'integration-landing') integrationLanding(passthrough);
else if (mode === 'e2e') await e2e();
else if (mode === 'all') {
  unit();
  await integration();
  await e2e();
} else {
  console.error(`unknown test mode: ${mode}`);
  process.exit(1);
}
