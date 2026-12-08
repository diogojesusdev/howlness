import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const fake = args.has('--fake') || process.env.HOWLNESS_FAKE_MODEL === '1';
const token = crypto.randomBytes(18).toString('base64url');
const port = Number(process.env.HOWLNESS_PORT ?? 8787);
const uiPort = Number(process.env.HOWLNESS_UI_PORT ?? 1420);
const dataDir = path.join(root, '.dev-data');

const parseVersion = (text) => {
  const match = /v?(\d+)\.(\d+)\.(\d+)/.exec(String(text).trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
};

const atLeast = (version, minimum) => {
  for (let index = 0; index < 3; index += 1) {
    if (version[index] > minimum[index]) return true;
    if (version[index] < minimum[index]) return false;
  }
  return true;
};

function pickNode() {
  const minimum = [22, 19, 0];
  const candidates = [
    process.env.HOWLNESS_NODE,
    path.join(root, '.tools', 'node', 'node.exe'),
    process.execPath,
    'node',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const version = execFileSync(candidate, ['--version'], { encoding: 'utf8' });
      const parsed = parseVersion(version);
      if (parsed && atLeast(parsed, minimum)) return { command: candidate, version: version.trim() };
    } catch {
      // try the next candidate
    }
  }
  return null;
}

const node = pickNode();
if (!node) {
  console.error('howlness needs Node.js 22.19 or newer.\nInstall it (winget install OpenJS.NodeJS.LTS) or set HOWLNESS_NODE to a node.exe.');
  process.exit(1);
}

fs.mkdirSync(dataDir, { recursive: true });
console.log(`howlness dev · node ${node.version} · ${fake ? 'mock model' : 'OpenRouter'} · http://localhost:${uiPort}`);

const tsx = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const vite = spawn(node.command, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')], {
  cwd: path.join(root, 'apps', 'desktop'),
  env: { ...process.env, VITE_ENGINE_PORT: String(port), VITE_ENGINE_TOKEN: token, HOWLNESS_UI_PORT: String(uiPort) },
  stdio: 'inherit',
});

/**
 * The engine can change itself: after applying new code it exits with code 75
 * and this launcher starts it again on the same port and token, so the UI
 * reconnects to the new engine by itself.
 */
const RESTART_EXIT_CODE = 75;
let engine = null;
let restarts = 0;
let stopping = false;

function startEngine() {
  const child = spawn(node.command, [tsx, path.join(root, 'apps', 'engine', 'src', 'main.ts')], {
    cwd: root,
    env: {
      ...process.env,
      HOWLNESS_PORT: String(port),
      HOWLNESS_TOKEN: token,
      HOWLNESS_DATA_DIR: dataDir,
      ...(fake ? { HOWLNESS_FAKE_MODEL: '1' } : {}),
    },
    stdio: 'inherit',
  });
  engine = child;
  // An engine that ran for a while is not flapping.
  const settled = setTimeout(() => { restarts = 0; }, 20_000);
  child.on('exit', (code) => {
    clearTimeout(settled);
    engine = null;
    if (stopping) return;
    if (code === RESTART_EXIT_CODE) {
      restarts += 1;
      if (restarts > 5) {
        console.error('howlness: the engine asked to restart too often; stopping. Fix the code, then run npm run dev again.');
        vite.kill();
        process.exit(1);
      }
      console.log('howlness: applying the harness change (starting the engine again)…');
      startEngine();
      return;
    }
    if (code && code !== 0) {
      console.error(`engine exited with ${code}`);
      vite.kill();
      process.exit(code);
    }
  });
}

startEngine();

const shutdown = () => {
  stopping = true;
  engine?.kill();
  vite.kill();
  setTimeout(() => process.exit(0), 250);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
