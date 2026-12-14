/**
 * End-to-end smoke test for the boot path: the engine must answer before the PI
 * SDK has loaded, bring the runtime up on demand, and run a real session through
 * the mock provider. No test framework, no process pipes: it writes the engine's
 * output to files so it also works in a restricted shell.
 *
 *   node scripts/perf-smoke.mjs           # fresh data dir
 *   node scripts/perf-smoke.mjs --reuse   # keep it (second launch uses the model cache)
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinnedNodePath } from './lib/pinned-node.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundledNode = pinnedNodePath(root);
const node = fs.existsSync(bundledNode) ? bundledNode : process.execPath;
const dist = path.join(root, '.tmp-perf', 'dist', 'main.js');
const work = path.join(root, '.tmp-perf', 'smoke');
const dataDir = path.join(work, 'data');
const workspace = path.join(work, 'workspace');

if (!fs.existsSync(dist)) {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(process.execPath, [
    path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
    '-p',
    path.join(root, 'apps', 'engine', 'tsconfig.json'),
    '--noEmit', 'false',
    '--outDir', path.join(root, '.tmp-perf', 'dist'),
  ], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!process.argv.includes('--reuse')) fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(workspace, { recursive: true });
fs.writeFileSync(path.join(workspace, 'README.md'), '# smoke\n');

const out = path.join(work, 'out.log');
const err = path.join(work, 'err.log');
const outFd = fs.openSync(out, 'w');
const errFd = fs.openSync(err, 'w');
const token = 'smoke-token';
const started = performance.now();
const child = spawn(node, [dist], {
  cwd: root,
  env: {
    ...process.env,
    HOWLNESS_FAKE_MODEL: '1',
    HOWLNESS_PORT: '0',
    HOWLNESS_TOKEN: token,
    HOWLNESS_DATA_DIR: dataDir,
    HOWLNESS_DEBUG: '1',
  },
  stdio: ['ignore', outFd, errFd],
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const read = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

let port = 0;
for (let waited = 0; waited < 30_000 && !port; waited += 25) {
  await sleep(25);
  const match = /HOWLNESS_READY (\{.*\})/.exec(read(out));
  if (match) port = JSON.parse(match[1]).port;
}
if (!port) {
  console.error('no READY line');
  console.error(read(err));
  child.kill('SIGKILL');
  process.exit(1);
}
const readyMs = Math.round(performance.now() - started);

const base = `http://127.0.0.1:${port}`;
const api = async (method, url, body) => {
  const response = await fetch(`${base}${url}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${method} ${url} -> ${response.status}: ${data?.error ?? text}`);
  return data;
};

try {
  const stateStarted = performance.now();
  const state = await api('GET', '/api/state');
  const stateMs = Math.round(performance.now() - stateStarted);
  const scope = await api('POST', '/api/scopes', { kind: 'folder', path: workspace });
  const sessionStarted = performance.now();
  const session = await api('POST', `/api/scopes/${scope.id}/sessions`, { prompt: 'hello' });
  const sessionMs = Math.round(performance.now() - sessionStarted);
  let answer = null;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    await sleep(250);
    const chat = await api('GET', `/api/sessions/${session.id}/chat`);
    answer = chat.items.find((item) => item.kind === 'assistant') ?? null;
    if (answer) break;
  }
  const models = await api('GET', '/api/models');
  console.log(JSON.stringify({
    readyMs,
    stateMs,
    modelsAtState: state.models.length,
    modelsAfterRuntime: models.models.length,
    firstSessionMs: sessionMs,
    answered: !!answer,
    answerChars: answer?.text?.length ?? 0,
  }, null, 2));
} catch (error) {
  console.error(String(error));
  console.error(read(err).slice(-3000));
  process.exitCode = 1;
} finally {
  child.kill('SIGKILL');
  fs.closeSync(outFd);
  fs.closeSync(errFd);
}
