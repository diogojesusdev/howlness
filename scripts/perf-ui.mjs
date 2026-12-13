/**
 * UI performance probe: serves the built SPA, drives it in headless Chromium and
 * reports startup timings, CPU cost while sessions stream, and the composer's
 * input latency (keypress to the frame that shows it) while idle and while
 * several sessions stream at once.
 *
 * The input latency is what a person feels when the rail gets busy: it is
 * measured with real key events through CDP, one character and one Backspace
 * per sample, never Enter.
 *
 * The engine must already be running with the mock provider on the port/token the
 * SPA was built with (8787 / dev-token by default):
 *
 *   $env:HOWLNESS_FAKE_MODEL='1'; $env:HOWLNESS_PORT='8787';
 *   $env:HOWLNESS_TOKEN='dev-token'; $env:HOWLNESS_DATA_DIR='.tmp-perf/ui-data'
 *   node .tmp-perf/dist/main.js
 *
 *   node scripts/perf-ui.mjs                 # 1 stream, 10s
 *   node scripts/perf-ui.mjs --sessions 3    # 3 concurrent streams
 *   node scripts/perf-ui.mjs --no-animations # same with every CSS animation off: what the animations cost
 */
import { createServer } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const valueOf = (flag, fallback) => {
  const index = argv.indexOf(flag);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};
const engineBase = valueOf('--engine', 'http://127.0.0.1:8787');
const token = valueOf('--token', 'dev-token');
const port = Number(valueOf('--serve', '4180'));
const streams = Number(valueOf('--sessions', '1'));
const seconds = Number(valueOf('--seconds', '10'));
const dist = path.join(root, 'apps', 'desktop', 'dist');
const workspace = path.join(root, '.tmp-perf', 'ui-workspace');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

async function api(method, url, body) {
  const response = await fetch(`${engineBase}${url}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${method} ${url} → ${response.status}: ${data?.error ?? text}`);
  return data;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out');
}

fs.mkdirSync(workspace, { recursive: true });
fs.writeFileSync(path.join(workspace, 'README.md'), '# perf workspace\n');

const state = await api('GET', '/api/state');
let scope = state.scopes.find((item) => item.kind === 'folder' && item.path === workspace) ?? state.scopes[0];
if (!scope) scope = await api('POST', '/api/scopes', { kind: 'folder', path: workspace });
let session = state.sessions.find((item) => item.scopeId === scope.id && item.kind !== 'temporary');
if (!session) {
  session = await api('POST', `/api/scopes/${scope.id}/sessions`, { prompt: 'hello' });
}
const extra = [];
while (extra.length < streams - 1) {
  const created = await api('POST', `/api/scopes/${scope.id}/sessions`, { prompt: 'hello there' });
  extra.push(created);
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let file = path.join(dist, decodeURIComponent(url.pathname));
  if (!file.startsWith(dist)) return res.writeHead(403).end();
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  const body = fs.readFileSync(file);
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'content-length': body.length });
  res.end(body);
});
await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

// E2E uses the system Chrome (no downloaded browser is kept in this repo).
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1320, height: 840 } });
const cdp = await page.context().newCDPSession(page);
await cdp.send('Performance.enable');

await page.addInitScript(() => {
  window.__perf = { longTasks: 0, longTaskMs: 0, frames: 0, maxFrameGap: 0, startedAt: 0 };
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__perf.longTasks += 1;
        window.__perf.longTaskMs += entry.duration;
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    // older chromium
  }
});

// --css '<rules>' adds a stylesheet before the app starts, to measure what a rule would save.
const extraCss = argv.includes('--no-animations') ? '*, *::before, *::after { animation: none !important; transition: none !important; }' : valueOf('--css', '');
if (extraCss) {
  await page.addInitScript((css) => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.appendChild(style);
    });
  }, extraCss);
}

const navigationStarted = Date.now();
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !document.body.textContent?.includes('Starting the engine'), null, { timeout: 60000 });
await page.waitForSelector('.ws-chat', { timeout: 60000 });
const readyMs = Date.now() - navigationStarted;
// Open the session under test: the window comes up with nothing selected.
await page.locator('.hz-sess-open').filter({ hasText: session.title ?? '' }).first().click();
await page.waitForSelector('.ws-composer textarea', { timeout: 60000 });
await page.waitForSelector('.hl-thread, .ws-chat', { timeout: 60000 });
const firstPaint = await page.evaluate(() => {
  const entry = performance.getEntriesByType('paint').find((item) => item.name === 'first-contentful-paint');
  return entry ? entry.startTime : null;
});

const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((item) => [item.name, item.value]));
const trim = (value) => Number(value.toFixed(3));

const boot = await metrics();
await sleep(3000);
const idle = await metrics();

/** Types a character and a Backspace, and reads the keypress→frame latency the page recorded. */
async function typeSamples(count) {
  await page.evaluate(() => {
    window.__typing = [];
    const composer = document.querySelector('.ws-composer textarea');
    if (!composer || composer.dataset.typingProbe) return;
    composer.dataset.typingProbe = '1';
    composer.addEventListener('keydown', () => {
      const startedAt = performance.now();
      requestAnimationFrame(() => window.__typing.push(performance.now() - startedAt));
    });
  });
  await page.click('.ws-composer textarea');
  for (let index = 0; index < count; index += 1) {
    await page.keyboard.type('x');
    await page.keyboard.press('Backspace');
    await sleep(70);
  }
  const samples = await page.evaluate(() => window.__typing ?? []);
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q) => (sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))].toFixed(1)) : null);
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

const typingIdle = await typeSamples(10);

// Start `streams` concurrent turns; the UI shows the first one.
const all = [session, ...extra];
for (const item of all) await api('POST', `/api/sessions/${item.id}/message`, { text: '[slow] go' });
await page.evaluate(() => {
  window.__perf.startedAt = performance.now();
  window.__perf.longTasks = 0;
  window.__perf.longTaskMs = 0;
  window.__perf.frames = 0;
  window.__perf.maxFrameGap = 0;
  let last = performance.now();
  const tick = (now) => {
    window.__perf.frames += 1;
    window.__perf.maxFrameGap = Math.max(window.__perf.maxFrameGap, now - last);
    last = now;
    if (now - window.__perf.startedAt < 120000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
// A CPU profile of the page for the streaming window: it says which rendering work the streams actually cost.
const profileFile = path.join(root, '.tmp-perf', 'runs', `ui-${streams}.cpuprofile`);
if (valueOf('--profile', '1') === '1') {
  fs.mkdirSync(path.dirname(profileFile), { recursive: true });
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
}

// Type while every session streams, then let the rest of the window run undisturbed.
const typingStarted = Date.now();
const typingStreaming = await typeSamples(10);
await sleep(Math.max(0, seconds * 1000 - (Date.now() - typingStarted)));
const streaming = await metrics();
const perf = await page.evaluate(() => window.__perf);
// Which animations are running right now, by name and element: the ones that animate paint properties cost style work every frame.
const animations = await page.evaluate(() => {
  const counts = {};
  for (const animation of document.getAnimations()) {
    const target = animation.effect?.target;
    const cls = String(target?.className?.baseVal ?? target?.className ?? '').split(' ').filter(Boolean).slice(0, 3).join('.');
    const key = `${animation.animationName ?? animation.transitionProperty ?? '?'} on ${target?.tagName?.toLowerCase() ?? '?'}${cls ? '.' + cls : ''}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
});
let pageProfile = null;
if (valueOf('--profile', '1') === '1') {
  pageProfile = (await cdp.send('Profiler.stop')).profile;
  fs.writeFileSync(profileFile, JSON.stringify(pageProfile));
}

const report = {
  engine: engineBase,
  typing: { idle: typingIdle, streaming: typingStreaming },
  sessionsStreaming: all.length,
  animations,
  startup: {
    navigationToChatMs: readyMs,
    firstContentfulPaintMs: firstPaint === null ? null : Math.round(firstPaint),
    jsHeapMb: trim((boot.JSHeapUsedSize ?? 0) / 1048576),
  },
  idle3s: {
    taskMs: trim((idle.TaskDuration - boot.TaskDuration) * 1000),
    scriptMs: trim((idle.ScriptDuration - boot.ScriptDuration) * 1000),
    layoutMs: trim((idle.LayoutDuration - boot.LayoutDuration) * 1000),
  },
  streaming: {
    seconds,
    taskMs: trim((streaming.TaskDuration - idle.TaskDuration) * 1000),
    scriptMs: trim((streaming.ScriptDuration - idle.ScriptDuration) * 1000),
    layoutMs: trim((streaming.LayoutDuration - idle.LayoutDuration) * 1000),
    styleMs: trim((streaming.RecalcStyleDuration - idle.RecalcStyleDuration) * 1000),
    longTasks: perf.longTasks,
    longTaskMs: trim(perf.longTaskMs),
    frames: perf.frames,
    maxFrameGapMs: trim(perf.maxFrameGap),
    jsHeapMbEnd: trim((streaming.JSHeapUsedSize ?? 0) / 1048576),
    profile: pageProfile ? path.relative(root, profileFile) : null,
  },
};
console.log(JSON.stringify(report, null, 2));

await browser.close();
server.close();
