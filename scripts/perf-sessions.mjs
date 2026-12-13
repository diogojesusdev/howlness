/**
 * Session throughput probe: boots the real engine with the deterministic mock provider and measures how a session's
 * turns slow down when several sessions run at once — turn wall time, per-tool latency, the phases inside a turn, and
 * a CPU profile of the engine with idle time excluded, so the answer says where the time goes and not only that it is
 * gone.
 *
 *   node scripts/perf-sessions.mjs                        # 1 vs 8 sessions
 *   node scripts/perf-sessions.mjs --sessions 16          # 1 vs 16
 *   node scripts/perf-sessions.mjs --tools 0 --turns 3    # stream-only turns
 *   node scripts/perf-sessions.mjs --save-profile         # also keep each scenario's .cpuprofile (see perf-callers.mjs)
 *
 * It starts its own engine on a free port in a throwaway folder under `.tmp-perf/` and leaves the report there. The
 * profile is taken over the inspector protocol, so the engine runs in this process tree but with no code of its own
 * changed (a `--cpu-prof` file is only written on a clean exit, which a killed engine never has).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const valueOf = (flag, fallback) => {
  const index = argv.indexOf(flag);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};
const flag = (name) => argv.includes(name);
const sessions = Number(valueOf('--sessions', '8'));
const tools = Number(valueOf('--tools', '6'));
const turns = Number(valueOf('--turns', '3'));
const outDir = path.resolve(root, valueOf('--out', '.tmp-perf/perf-sessions'));
const profile = !flag('--no-profile');
const saveProfile = flag('--save-profile');
const token = 'perf-token';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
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

function stats(values) {
  const clean = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (!clean.length) return null;
  const sorted = [...clean].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    n: sorted.length,
    p50: Number(at(0.5).toFixed(1)),
    p95: Number(at(0.95).toFixed(1)),
    max: Number(sorted[sorted.length - 1].toFixed(1)),
  };
}

async function boot({ port, dataDir, workspace }) {
  // `--import tsx` keeps the engine in the process the inspector attaches to (the tsx CLI would fork a child, and the
  // profile would be of the wrapper).
  const child = spawn(process.execPath, ['--inspect=0', '--import', 'tsx', path.join(root, 'apps', 'engine', 'src', 'main.ts')], {
    cwd: root,
    windowsHide: true,
    env: { ...process.env, HOWLNESS_FAKE_MODEL: '1', HOWLNESS_PORT: String(port), HOWLNESS_TOKEN: token, HOWLNESS_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  child.stdout?.on('data', (chunk) => log.push(String(chunk)));
  child.stderr?.on('data', (chunk) => log.push(String(chunk)));
  let exited = null;
  child.on('exit', (code) => { exited = code; });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (exited !== null) throw new Error(`engine exited (${exited}):\n${log.join('')}`);
    try {
      const response = await fetch(`${base}/api/health`, { headers: { authorization: `Bearer ${token}` } });
      if (response.ok) return { child, base, log: () => log.join('') };
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error(`engine did not become ready:\n${log.join('')}`);
}

/** Waits for the child's "Debugger listening on ws://…" line and speaks just enough CDP to profile it. */
async function attachInspector(readOutput, interval = 200) {
  let socket = null;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const match = /(ws:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]+)/.exec(readOutput());
    if (match) {
      socket = new WebSocket(match[1]);
      await new Promise((resolve, reject) => {
        socket.on('open', resolve);
        socket.on('error', reject);
      });
      break;
    }
    await sleep(100);
  }
  if (!socket) throw new Error('the engine inspector did not come up');
  let id = 0;
  const pending = new Map();
  socket.on('message', (data) => {
    const message = JSON.parse(String(data));
    const settle = pending.get(message.id);
    if (settle) {
      pending.delete(message.id);
      settle(message.result ?? message.error);
    }
  });
  const send = (method, params = {}) => new Promise((resolve) => {
    id += 1;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  await send('Profiler.enable');
  await send('Profiler.setSamplingInterval', { interval });
  return {
    start: () => send('Profiler.start'),
    stop: async () => (await send('Profiler.stop')).profile,
    close: () => socket.close(),
  };
}

/** Self time per function and per file, and the share of busy time (idle excluded): a flame chart's leaves. */
function topFunctions(profileData, limit = 12) {
  const notWork = new Set(['(idle)', '(program)', '(root)', '(garbage collector)']);
  const nodes = new Map(profileData.nodes.map((node) => [node.id, node]));
  const functions = new Map();
  const files = new Map();
  let busy = 0;
  for (let index = 0; index < profileData.samples.length; index += 1) {
    const node = nodes.get(profileData.samples[index]);
    if (!node) continue;
    const frame = node.callFrame;
    if (notWork.has(frame.functionName)) continue;
    const micros = profileData.timeDeltas[index] ?? 0;
    busy += micros;
    const file = (frame.url || '').split(/[\\/]/).slice(-2).join('/');
    const key = `${frame.functionName || '(anonymous)'} @ ${file}:${frame.lineNumber + 1}`;
    functions.set(key, (functions.get(key) ?? 0) + micros);
    files.set(file || '(native)', (files.get(file || '(native)') ?? 0) + micros);
  }
  const share = (micros) => (busy ? Number(((micros / busy) * 100).toFixed(1)) : 0);
  return {
    busyMs: Math.round(busy / 1000),
    top: [...functions.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)
      .map(([name, micros]) => ({ name, ms: Number((micros / 1000).toFixed(1)), share: share(micros) })),
    byFile: [...files.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([name, micros]) => ({ name, ms: Number((micros / 1000).toFixed(1)), share: share(micros) })),
  };
}

/** The engine process's own CPU time, sampled from Windows (ms of user + kernel time). */
async function cpuTimeMs(pid) {
  const { execFileSync } = await import('node:child_process');
  try {
    const output = execFileSync('powershell', ['-NoProfile', '-Command',
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").KernelModeTime + (Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").UserModeTime`],
    { encoding: 'utf8' }).trim();
    const ticks = Number(output.split('\n').pop());
    return Number.isFinite(ticks) ? ticks / 10_000 : null;
  } catch {
    return null;
  }
}

function client(base) {
  return async (method, url, body) => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${url} → ${response.status}: ${text}`);
    return text ? JSON.parse(text) : null;
  };
}

/** Every event with its arrival time, which is what a turn's phases are measured from. */
function eventFeed(base) {
  const events = [];
  const socket = new WebSocket(`${base.replace('http', 'ws')}/events?token=${token}`);
  const ready = new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('error', (event) => reject(new Error(`event feed failed: ${String(event?.message ?? event)}`)));
  });
  socket.addEventListener('message', (message) => {
    const parsed = JSON.parse(String(message.data));
    if (parsed.type !== 'hello') events.push({ at: Date.now(), event: parsed });
  });
  return { events, ready, close: () => socket.close() };
}

const toolPrompt = (tag) => `${tag} ${Array.from({ length: tools }, () => '[call read {"path":"README.md"}]').join(' ')}`;
const plainPrompt = (tag) => `${tag} please answer briefly`;

function analyze(slice, postedAt, endedAt) {
  const deltas = slice.filter((entry) => entry.event.type === 'text.delta').map((entry) => entry.at);
  const starts = new Map();
  const toolLatency = [];
  const toolStarts = [];
  for (const entry of slice) {
    if (entry.event.type === 'tool.start') {
      starts.set(entry.event.callId, entry.at);
      toolStarts.push(entry.at);
    }
    if (entry.event.type === 'tool.end') {
      const start = starts.get(entry.event.callId);
      if (start) toolLatency.push(entry.at - start);
    }
  }
  return {
    wallMs: endedAt - postedAt,
    acceptMs: (slice.length ? slice[0].at : postedAt) - postedAt,
    toolLatency,
    // One tool call is a whole provider round-trip: the gap between two starts is the engine's own handling of it.
    cycleGaps: toolStarts.slice(1).map((at, index) => at - toolStarts[index]),
    deltaGaps: deltas.slice(1).map((at, index) => at - deltas[index]),
    events: slice.length,
  };
}

async function runTurn({ api, feed, sessionId, prompt, budgetMs = 300_000 }) {
  const from = feed.events.length;
  const postedAt = Date.now();
  await api('POST', `/api/sessions/${sessionId}/message`, { text: prompt });
  const deadline = Date.now() + budgetMs;
  let endedAt = null;
  while (Date.now() < deadline) {
    const found = feed.events.slice(from).find((entry) => entry.event.type === 'run.end' && entry.event.sessionId === sessionId);
    if (found) { endedAt = found.at; break; }
    await sleep(20);
  }
  return analyze(feed.events.slice(from).filter((entry) => entry.event.sessionId === sessionId), postedAt, endedAt ?? Date.now());
}

/** `turns` rounds in which every session gets one prompt at the same time; the slowest round is the wall. */
async function measure({ api, feed, ids, prompt, rounds }) {
  const collected = [];
  const roundMs = [];
  for (let turn = 0; turn < rounds; turn += 1) {
    const text = prompt(`[perf-${turn}]`);
    const startedAt = Date.now();
    collected.push(...await Promise.all(ids.map((id) => runTurn({ api, feed, sessionId: id, prompt: text }))));
    roundMs.push(Date.now() - startedAt);
    await sleep(1200);
  }
  const turnsTotal = collected.length;
  const totalMs = roundMs.reduce((sum, value) => sum + value, 0);
  return {
    turns: turnsTotal,
    wall: stats(collected.map((turn) => turn.wallMs)),
    accept: stats(collected.map((turn) => turn.acceptMs)),
    toolLatency: stats(collected.flatMap((turn) => turn.toolLatency)),
    cycleGap: stats(collected.flatMap((turn) => turn.cycleGaps)),
    deltaGap: stats(collected.flatMap((turn) => turn.deltaGaps)),
    turnsPerMinute: Number(((turnsTotal / totalMs) * 1000 * 60).toFixed(1)),
    perSessionTurnsPerMinute: Number(((turnsTotal / totalMs) * 1000 * 60 / ids.length).toFixed(1)),
  };
}

async function profiled(engine, inspector, name, run) {
  const before = profile ? await cpuTimeMs(engine.child.pid) : null;
  const startedAt = performance.now();
  if (profile) await inspector.start();
  const result = await run();
  const wallMs = performance.now() - startedAt;
  const profileData = profile ? await inspector.stop() : null;
  if (profileData && saveProfile) fs.writeFileSync(path.join(outDir, `${name}.cpuprofile`), JSON.stringify(profileData));
  const busy = profileData ? topFunctions(profileData) : null;
  const after = profile ? await cpuTimeMs(engine.child.pid) : null;
  return {
    ...result,
    cpu: before === null || after === null ? null : {
      engineMs: Math.round(after - before),
      coresUsed: Number((((after - before) / wallMs) * 100).toFixed(0)),
      cores: os.cpus().length,
    },
    ...(busy ?? {}),
  };
}

const port = await freePort();
fs.mkdirSync(outDir, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(outDir, `data-${port}-`));
const workspace = fs.mkdtempSync(path.join(outDir, `ws-${port}-`));
fs.writeFileSync(path.join(workspace, 'README.md'), '# perf workspace\n');

const engine = await boot({ port, dataDir, workspace });
const inspector = profile ? await attachInspector(engine.log) : null;
const api = client(engine.base);
const feed = eventFeed(engine.base);
await feed.ready;
const scope = await api('POST', '/api/scopes', { kind: 'folder', path: workspace });
const ids = [];
for (let index = 0; index < sessions; index += 1) {
  ids.push((await api('POST', `/api/scopes/${scope.id}/sessions`, { prompt: `warm ${index}`, title: `perf ${index}` })).id);
}
// Warm the engine (PI's runtime import alone is seconds) before anything is profiled: the profiles then show steady
// state instead of module loading.
await Promise.all(ids.map((id) => runTurn({ api, feed, sessionId: id, prompt: plainPrompt('warm-up') })));
await measure({ api, feed, ids, prompt: plainPrompt, rounds: 1 });

const report = { at: new Date().toISOString(), sessions, tools, turns, scenarios: [] };
const solo = () => ({ api, feed, ids: ids.slice(0, 1), prompt: tools ? toolPrompt : plainPrompt, rounds: turns });
const all = () => ({ api, feed, ids, prompt: tools ? toolPrompt : plainPrompt, rounds: turns });
report.scenarios.push({ label: 'solo', sessions: 1, ...await profiled(engine, inspector, 'solo', async () => measure(solo())) });
report.scenarios.push({ label: `many${sessions}`, sessions, ...await profiled(engine, inspector, 'many', async () => measure(all())) });
// A second solo run after the busy one: a drift (a growing index, a heap) shows up here, not as "more sessions".
report.scenarios.push({ label: 'solo-again', sessions: 1, ...await profiled(engine, inspector, 'solo-again', async () => measure(solo())) });

// What the window reads on connect and on every reconnect, while every session streams.
const stateBusy = [];
{
  const running = Promise.all(ids.map((id) => runTurn({ api, feed, sessionId: id, prompt: plainPrompt('[perf-busy]') })));
  let done = false;
  void running.then(() => { done = true; });
  while (!done) {
    const startedAt = performance.now();
    await api('GET', '/api/state');
    stateBusy.push(performance.now() - startedAt);
    await sleep(50);
  }
  await running;
}
report.stateWhileBusyMs = stats(stateBusy);

feed.close();
inspector?.close();
fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);

const row = (label, value, width) => `${label.padEnd(width)}${value}`;
for (const scenario of report.scenarios) {
  const format = (entry) => (entry ? `p50 ${String(entry.p50).padStart(7)} ms   p95 ${String(entry.p95).padStart(7)} ms` : '—');
  console.log(`\n${scenario.label} (${scenario.sessions} session${scenario.sessions === 1 ? '' : 's'})${scenario.cpu ? ` · engine CPU ${scenario.cpu.engineMs} ms (${scenario.cpu.coresUsed}% of ${scenario.cpu.cores} cores)` : ''}`);
  console.log(row('  turn wall', format(scenario.wall), 16));
  console.log(row('  accept', format(scenario.accept), 16));
  console.log(row('  per tool call', format(scenario.toolLatency), 16));
  console.log(row('  tool cycle', format(scenario.cycleGap), 16));
  console.log(row('  stream delta', format(scenario.deltaGap), 16));
  console.log(`  turns/minute  ${scenario.turnsPerMinute} total · ${scenario.perSessionTurnsPerMinute} per session`);
  if (scenario.byFile) console.log(`  busiest files ${scenario.byFile.slice(0, 4).map((entry) => `${entry.name} ${entry.ms}ms (${entry.share}%)`).join(' · ')}`);
}
console.log(`\n/api/state while every session streams: p50 ${report.stateWhileBusyMs?.p50} ms, p95 ${report.stateWhileBusyMs?.p95} ms`);
console.log(`report: ${path.relative(root, path.join(outDir, 'report.json'))}`);

engine.child.kill();
await sleep(1000);
for (const dir of [dataDir, workspace]) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* best effort */ }
}
process.exit(0);
