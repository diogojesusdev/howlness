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
 * Usage: node scripts/chat-suite.mjs [unit|integration|e2e|all] [...playwright args]
 */
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTestEngine, bundlePath } from './build-test-engine.mjs';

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
  const candidates = [process.env.HOWLNESS_NODE, path.join(root, '.tools', 'node', 'node.exe'), process.execPath, 'node'].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const parsed = parseVersion(execFileSync(candidate, ['--version'], { encoding: 'utf8' }));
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

function vitestProject(label, projectRoot, test) {
  const { file } = writeConfig(label, projectRoot, test);
  run(node, [vitest, 'run', '--root', projectRoot, '--config', file], projectRoot);
}

function unit() {
  const engineRoot = path.join(root, 'apps', 'engine');
  console.log(`\n▸ engine unit tests · ${node}`);
  vitestProject('unit-engine', engineRoot, {
    include: ['test/permissions.test.ts', 'test/store.test.ts', 'test/files.test.ts', 'test/notes.test.ts', 'test/memory.test.ts', 'test/timeline.test.ts', 'test/secrets.test.ts', 'test/core.test.ts', 'test/plan.test.ts', 'test/ui-tools.test.ts', 'test/session-tools.test.ts', 'test/skills.test.ts', 'test/agents.test.ts', 'test/asset-github.test.ts', 'test/mcp.test.ts', 'test/mcp-probe.test.ts', 'test/mcp-kubernetes.test.ts', 'test/emoji.test.ts', 'test/copilot.test.ts', 'test/reviews.test.ts', 'test/tool-images.test.ts', 'test/attachments.test.ts', 'test/git.test.ts', 'test/source-control.test.ts', 'test/openspec/*.test.ts'],
    environment: 'node',
    // Keep the developer's real ~/.copilot out of the run: the engine reads the
    // Copilot CLI's MCP, skills and agents folders, and a real one lands in the
    // assertions. This is the config that actually runs, so the file is listed
    // here as well as in apps/engine/vitest.config.ts.
    setupFiles: ['test/helpers/no-copilot-home.ts'],
    testTimeout: 10_000,
  });

  const uiRoot = path.join(root, 'apps', 'desktop');
  console.log('\n▸ UI + desktop shell unit tests');
  vitestProject('unit-ui', uiRoot, {
    include: ['src/lib/rich.test.ts', 'src/lib/notifyPolicy.test.ts', 'src/lib/notifyText.test.ts', 'src/lib/format.test.ts', 'src/lib/reviewLinks.test.ts', 'src/lib/secretDetect.test.ts', 'src/lib/sourceControl.test.ts', 'src/lib/openspec/*.test.ts', 'electron/*.test.ts'],
    environment: 'node',
    testTimeout: 10_000,
  });
}

async function integration() {
  await buildTestEngine();
  const engineRoot = path.join(root, 'apps', 'engine');
  console.log(`\n▸ engine integration tests · ${node}`);
  vitestProject('integration', engineRoot, {
    include: ['test/engine.integration.test.ts', 'test/openspec.integration.test.ts', 'test/reviews.integration.test.ts', 'test/openspec-orchestrator.integration.test.ts', 'test/source-control.integration.test.ts', 'test/openspec-extras.integration.test.ts', 'test/openspec-repos.integration.test.ts', 'test/openspec-parity.integration.test.ts', 'test/mcp-on-request.integration.test.ts', 'test/openspec-env.integration.test.ts'],
    environment: 'node',
    // The engine these tests boot inherits this environment, so the same sandbox
    // keeps a real ~/.copilot out of it.
    setupFiles: ['test/helpers/no-copilot-home.ts'],
    testTimeout: 90_000,
    hookTimeout: 90_000,
    fileParallelism: false,
  });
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
  // e2e/desktop.spec.ts launches the Electron shell from its built bundle.
  run(node, [path.join(root, 'scripts', 'build-electron.mjs')]);
  console.log(`\n▸ browser E2E · ${node} + system Chrome`);
  // Playwright puts profiles and artifacts under the system temp dir, which the
  // sandbox does not allow here; keep everything inside the repository.
  const tmp = path.join(root, '.e2e-runs', 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const enginePort = await freePort();
  let uiPort = await freePort();
  while (uiPort === enginePort) uiPort = await freePort();
  // Ports and the workspace are chosen once here: the Playwright config is
  // re-evaluated in every worker, so generating them there would desync workers.
  const runDir = path.join(root, '.e2e-runs', `${Date.now()}`);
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
  });
}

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
