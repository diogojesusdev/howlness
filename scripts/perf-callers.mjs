/**
 * Who calls the hot functions: reads a `.cpuprofile` (perf-sessions.mjs --save-profile) and prints, for the busiest
 * functions by self time, the call paths that lead to them, with idle time excluded.
 *
 *   node scripts/perf-callers.mjs .tmp-perf/perf-sessions/many.cpuprofile [--top 12] [--depth 6] [--match writeFile]
 */
import fs from 'node:fs';

const argv = process.argv.slice(2);
const file = argv.find((arg) => !arg.startsWith('--') && fs.existsSync(arg));
const valueOf = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
if (!file) {
  console.error('usage: node scripts/perf-callers.mjs <file.cpuprofile> [--top 12] [--depth 6] [--match text]');
  process.exit(1);
}
const top = Number(valueOf('--top', '12'));
const depth = Number(valueOf('--depth', '6'));
const match = valueOf('--match', '');
const profile = JSON.parse(fs.readFileSync(file, 'utf8'));
const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
const parent = new Map();
for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);

const self = new Map();
profile.samples.forEach((id, index) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[index] ?? 0)));
const notWork = new Set(['(idle)', '(program)', '(root)', '(garbage collector)']);
const label = (node) => {
  const frame = node.callFrame;
  const where = (frame.url || '').split(/[\\/]/).slice(-2).join('/');
  return `${frame.functionName || '(anonymous)'} ${where}:${frame.lineNumber + 1}`;
};

// Self time per function, then per distinct call path (the frames above it).
const byFunction = new Map();
for (const [id, micros] of self) {
  const node = nodes.get(id);
  if (!node || notWork.has(node.callFrame.functionName)) continue;
  const key = label(node);
  const entry = byFunction.get(key) ?? { micros: 0, paths: new Map() };
  entry.micros += micros;
  const path = [];
  for (let at = parent.get(id), steps = 0; at !== undefined && steps < depth; at = parent.get(at), steps += 1) {
    const frame = nodes.get(at);
    if (frame && !notWork.has(frame.callFrame.functionName)) path.push(label(frame));
  }
  const text = path.join('\n      <- ');
  entry.paths.set(text, (entry.paths.get(text) ?? 0) + micros);
  byFunction.set(key, entry);
}
const total = [...byFunction.values()].reduce((sum, entry) => sum + entry.micros, 0);
const ranked = [...byFunction.entries()].filter(([key]) => !match || key.includes(match)).sort((a, b) => b[1].micros - a[1].micros).slice(0, top);
for (const [key, entry] of ranked) {
  console.log(`${(entry.micros / 1000).toFixed(0).padStart(6)} ms ${((entry.micros / total) * 100).toFixed(1).padStart(5)}%  ${key}`);
  for (const [path, micros] of [...entry.paths.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)) {
    console.log(`        ${(micros / 1000).toFixed(0).padStart(5)} ms   <- ${path}`);
  }
}
