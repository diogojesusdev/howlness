/**
 * How much does one tool result cost in a long thread? TimelineStore.replace
 * used to rewrite the whole JSONL file; this measures that cost against the
 * append-only version. Compiles the engine first (the script imports the built
 * store) and runs it in a throwaway data directory.
 *
 *   node scripts/perf-timeline.mjs [items]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, '.tmp-perf', 'dist', 'timeline.js');
if (!fs.existsSync(dist)) {
  const result = spawnSync(process.execPath, [
    path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
    '-p',
    path.join(root, 'apps', 'engine', 'tsconfig.json'),
    '--noEmit', 'false',
    '--outDir', path.join(root, '.tmp-perf', 'dist'),
  ], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howlness-timeline-perf-'));
process.env.HOWLNESS_DATA_DIR = dir;
const { TimelineStore } = await import(pathToFileURL(dist).href);

const items = Number(process.argv[2] ?? '600');
const store = new TimelineStore();
const now = new Date().toISOString();
for (let index = 0; index < items; index += 1) {
  store.append('perf', {
    kind: index % 2 ? 'assistant' : 'user',
    id: `${index % 2 ? 'a' : 'u'}_${index}`,
    at: now,
    text: `Message ${index} `.repeat(20),
  });
}
const file = store.file('perf');
const before = fs.statSync(file).size;
const toolCalls = Math.floor(items / 4);
const started = performance.now();
for (let index = 0; index < toolCalls; index += 1) {
  store.replace('perf', {
    kind: 'assistant',
    id: `a_${index * 2 + 1}`,
    at: now,
    text: `Message updated ${index} `.repeat(20),
  });
}
const elapsed = performance.now() - started;
const after = fs.statSync(file).size;
const reloadStarted = performance.now();
const reloaded = new TimelineStore().list('perf');
const reloadMs = performance.now() - reloadStarted;

console.log(JSON.stringify({
  items,
  toolCalls,
  timelineKb: Math.round(before / 1024),
  replaceTotalMs: Math.round(elapsed),
  perReplaceMs: Number((elapsed / toolCalls).toFixed(2)),
  fileAfterKb: Math.round(after / 1024),
  reloadMs: Math.round(reloadMs),
  reloadedItems: reloaded.length,
  reloadedValueCorrect: reloaded.length === items,
}, null, 2));
fs.rmSync(dir, { recursive: true, force: true });
