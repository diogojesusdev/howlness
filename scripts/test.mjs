/**
 * Test launcher: always runs the suites on a Node that satisfies PI (>= 22.19),
 * even when the shell's `node` is older. Modes: unit | integration | e2e | all.
 */
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTestEngine, bundlePath } from './build-test-engine.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
  const candidates = [process.env.HOWLNESS_NODE, path.join(root, '.tools', 'node', 'node.exe'), process.execPath, 'node'].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const version = execFileSync(candidate, ['--version'], { encoding: 'utf8' });
      const parsed = parseVersion(version);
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

function run(command, args, cwd = root, extraEnv = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    cwd,
    env: { ...process.env, HOWLNESS_NODE: node, HOWLNESS_ENGINE_ENTRY: bundlePath, ...extraEnv },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/**
 * Configs are generated at run time inside .test-tmp so this suite cannot be
 * disturbed by other work in the same repository editing shared config files.
 */
function generatedConfig(name, root, test) {
  const dir = path.join(root, '.test-tmp');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(root, '.test-tmp', name);
  const body = `import { defineConfig } from 'vitest/config';\nexport default defineConfig(${JSON.stringify({ test })});\n`;
  fs.writeFileSync(file, body);
  return file;
}

function unit() {
  const engineRoot = path.join(root, 'apps', 'engine');
  const engineConfig = generatedConfig('vitest.unit.config.mjs', engineRoot, {
    include: ['test/permissions.test.ts', 'test/files.test.ts', 'test/timeline.test.ts', 'test/core.test.ts', 'test/ui-tools.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
  });
  console.log(`\n▸ engine unit tests · ${node}`);
  run(node, [vitest, 'run', '--root', engineRoot, '--config', engineConfig], engineRoot);

  const uiRoot = path.join(root, 'apps', 'desktop');
  const uiConfig = generatedConfig('vitest.unit.config.mjs', uiRoot, {
    include: ['src/lib/rich.test.ts', 'src/lib/notifyPolicy.test.ts', 'src/lib/format.test.ts', 'src/lib/reviewLinks.test.ts'],
    environment: 'node',
    testTimeout: 10_000,
  });
  console.log('\n▸ UI unit tests');
  run(node, [vitest, 'run', '--root', uiRoot, '--config', uiConfig], uiRoot);
}

async function integration() {
  await buildTestEngine();
  const engineRoot = path.join(root, 'apps', 'engine');
  const config = generatedConfig('vitest.integration.config.mjs', engineRoot, {
    include: [
      'test/engine*.integration.test.ts',
      'test/ui-browser.integration.test.ts',
      'test/ui-agent.integration.test.ts',
    ],
    environment: 'node',
    testTimeout: 90_000,
    hookTimeout: 90_000,
    fileParallelism: false,
  });
  console.log(`\n▸ engine integration tests · ${node}`);
  run(node, [vitest, 'run', '--root', engineRoot, '--config', config], engineRoot);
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

async function e2e() {
  await buildTestEngine();
  console.log(`\n▸ browser E2E · ${node} + system Chrome`);
  // Playwright puts profiles and artifacts under the system temp dir, which the
  // sandbox does not allow here: keep everything inside the repository instead.
  const tmp = path.join(root, '.e2e-runs', 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const enginePort = await freePort();
  let uiPort = await freePort();
  while (uiPort === enginePort) uiPort = await freePort();
  // One workspace and data dir for the whole run: the config is re-evaluated in
  // every worker, so anything generated there would change between workers.
  const runDir = path.join(root, '.e2e-runs', `${Date.now()}`);
  const workspace = path.join(runDir, 'workspace');
  const dataDir = path.join(runDir, 'data');
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'README.md'), '# e2e workspace\n');
  run(node, [playwright, 'test', ...process.argv.slice(3)], root, {
    TEMP: tmp,
    TMP: tmp,
    TMPDIR: tmp,
    E2E_ENGINE_PORT: String(enginePort),
    E2E_UI_PORT: String(uiPort),
    E2E_WORKSPACE: workspace,
    E2E_DATA_DIR: dataDir,
  });
}

const mode = process.argv[2] ?? 'unit';
if (mode === 'unit') unit();
else if (mode === 'integration') await integration();
else if (mode === 'e2e') await e2e();
else if (mode === 'all') {
  unit();
  await integration();
  await e2e();
} else {
  console.error(`unknown test mode: ${mode}`);
  process.exit(1);
}
