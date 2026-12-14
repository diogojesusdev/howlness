/**
 * Boot benchmark for the engine: spawns it exactly as the app does, waits for
 * the HOWLNESS_READY line and reports spawn→ready plus the engine's own stage
 * timings (HOWLNESS_DEBUG=1).
 *
 *   node scripts/perf-boot.mjs                 # compiled engine, 3 runs
 *   node scripts/perf-boot.mjs --tsx           # dev path (tsx), 3 runs
 *   node scripts/perf-boot.mjs --runs 5
 *   node scripts/perf-boot.mjs --sessions 200  # pre-populate the data dir
 *
 * Child output goes to files rather than pipes: piped stdio is blocked in the
 * sandboxed shell, and file descriptors behave the same everywhere. The tsx
 * path itself needs a process pipe, so it only works outside the sandbox; the
 * compiled path (what the packaged app runs) is the default.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinnedNodePath } from './lib/pinned-node.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundledNode = pinnedNodePath(root);
const node = fs.existsSync(bundledNode) ? bundledNode : process.execPath;

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const valueOf = (flag, fallback) => {
  const index = argv.indexOf(flag);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};

const runs = Number(valueOf('--runs', '3'));
const tsx = has('--tsx');
const sessions = Number(valueOf('--sessions', '0'));
const workDir = path.join(root, '.tmp-perf');
const dist = path.join(workDir, 'dist');

function killTree(child) {
  if (!child?.pid) return;
  try {
    child.kill('SIGKILL');
  } catch {
    // already gone
  }
  try {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {
    // taskkill is denied under the agent sandbox; the kill above is enough for a single process
  }
}

function seedData(dir, wanted) {
  if (wanted <= 0) return;
  fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true });
  const now = new Date().toISOString();
  const records = [];
  for (let index = 0; index < wanted; index += 1) {
    const id = `perf-${String(index).padStart(5, '0')}`;
    records.push({
      id,
      scopeId: 'f-perf',
      title: `Session ${index}`,
      kind: 'work',
      state: 'idle',
      cwd: root,
      presetId: 'default',
      model: null,
      thinking: 'medium',
      skills: [],
      parentId: null,
      launchedBy: null,
      reviewId: null,
      depth: 0,
      createdAt: now,
      updatedAt: now,
      costUsd: 0,
      tokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      contextWindow: 200000,
      contextTokens: 0,
      compactions: 0,
    });
    fs.writeFileSync(
      path.join(dir, 'sessions', `${id}.meta.json`),
      JSON.stringify({ questions: [], approvals: [], subagents: [] }),
    );
  }
  fs.writeFileSync(path.join(dir, 'sessions', 'index.json'), JSON.stringify(records, null, 2));
}

function buildCompiled() {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  const result = spawnSync(process.execPath, [
    tsc,
    '-p',
    path.join(root, 'apps', 'engine', 'tsconfig.json'),
    '--noEmit', 'false',
    '--outDir', dist,
  ], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('tsc failed');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function once(index) {
  const dir = fs.mkdtempSync(path.join(workDir, 'data-'));
  seedData(dir, sessions);
  const outFile = path.join(workDir, `run-${index}.out.log`);
  const errFile = path.join(workDir, `run-${index}.err.log`);
  const outFd = fs.openSync(outFile, 'w');
  const errFd = fs.openSync(errFile, 'w');
  const args = tsx
    ? [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(root, 'apps', 'engine', 'src', 'main.ts')]
    : [path.join(dist, 'main.js')];
  const started = performance.now();
  const child = spawn(node, args, {
    cwd: root,
    env: {
      ...process.env,
      HOWLNESS_FAKE_MODEL: '1',
      HOWLNESS_PORT: '0',
      HOWLNESS_TOKEN: 'perf-token',
      HOWLNESS_DATA_DIR: dir,
      HOWLNESS_DEBUG: '1',
    },
    stdio: ['ignore', outFd, errFd],
  });

  let result = null;
  for (let waited = 0; waited < 40_000 && !result; waited += 25) {
    await sleep(25);
    if (child.exitCode !== null) {
      result = { error: `engine exited ${child.exitCode}` };
      break;
    }
    let text = '';
    try {
      text = fs.readFileSync(outFile, 'utf8');
    } catch {
      // not written yet
    }
    if (text.includes('HOWLNESS_READY ')) result = { ready: performance.now() - started };
  }
  if (!result) result = { error: 'timeout' };

  const stderr = (() => {
    try {
      return fs.readFileSync(errFile, 'utf8');
    } catch {
      return '';
    }
  })();
  result.stages = [];
  for (const line of stderr.split('\n')) {
    const match = /^\[engine\] (\w+): (\d+)ms$/.exec(line.trim());
    if (match && !result.stages.some((stage) => stage.name === match[1])) {
      result.stages.push({ name: match[1], ms: Number(match[2]) });
    }
  }

  killTree(child);
  fs.closeSync(outFd);
  fs.closeSync(errFd);
  await sleep(150);
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

fs.mkdirSync(workDir, { recursive: true });
if (!tsx) buildCompiled();
console.log(`howlness engine boot · ${tsx ? 'tsx' : 'compiled'} · ${runs} run(s) · ${sessions} seeded session(s)`);

const results = [];
for (let index = 0; index < runs; index += 1) {
  const result = await once(index);
  if (result.error) {
    console.error(`run ${index + 1}: ${result.error}`);
    process.exitCode = 1;
    continue;
  }
  results.push(result);
  const stageText = result.stages.map((stage) => `${stage.name} ${stage.ms}ms`).join(' · ');
  console.log(`run ${index + 1}: ready ${result.ready.toFixed(0)}ms  (${stageText})`);
}

if (results.length > 1) {
  const values = results.map((result) => result.ready).sort((a, b) => a - b);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  console.log(`median ${values[Math.floor(values.length / 2)].toFixed(0)}ms · mean ${mean.toFixed(0)}ms · min ${values[0].toFixed(0)}ms · max ${values[values.length - 1].toFixed(0)}ms`);
}
