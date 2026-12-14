import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installNodeHint, pinnedNodePath } from './lib/pinned-node.mjs';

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
    pinnedNodePath(root),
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
  console.error(`howlness needs Node.js 22.19 or newer.\nInstall it (${installNodeHint()}) or set HOWLNESS_NODE to a node binary.`);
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

let engine = null;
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
  child.on('exit', (code) => {
    engine = null;
    if (stopping) return;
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
