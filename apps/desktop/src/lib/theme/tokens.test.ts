import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Ratchet for design tokens (see lib/ui/README.md, "Tokens"). Colours, font sizes and stacking order written as literals
 * drift apart (144 near-identical browns once), so every literal outside lib/theme/tokens.css is counted per file and
 * the count may never grow past tokens.baseline.json. New code uses a token: `var(--surface-sunken)`, or a token at
 * some opacity, `color-mix(in srgb, var(--primary) 16%, transparent)`.
 *
 * After removing literals, lower the baseline (it never raises one):
 *   $env:UPDATE_TOKEN_BASELINE='1'; npx vitest run --config vitest.config.ts src/lib/theme/tokens.test.ts
 */
type Metric = 'colour' | 'fontSize' | 'zIndex';
type Counts = Partial<Record<Metric, number>>;

const METRICS: { name: Metric; what: string; use: string; re: RegExp }[] = [
  {
    name: 'colour',
    what: 'literal colour (hex, rgb(), hsl())',
    use: 'a colour token from tokens.css, or color-mix(in srgb, var(--token) N%, transparent)',
    re: /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|\b(?:rgba?|hsla?)\(\s*[\d.]/g,
  },
  { name: 'fontSize', what: 'font size in px', use: 'a type token (planned)', re: /font-size:\s*[\d.]+px|\bfont:[^;}]*?[\d.]+px/g },
  { name: 'zIndex', what: 'numeric z-index', use: 'a layer token (planned)', re: /z-index:\s*-?\d/g },
];

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASELINE = path.resolve(src, 'lib/theme/tokens.baseline.json');
const TOKENS = 'lib/theme/tokens.css';

function styleFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return styleFiles(full);
    return /\.(svelte|css)$/.test(name) ? [full] : [];
  });
}

/** What a file styles with: scripts and comments carry no styling (and `#each` or a note about #fff is not a colour). */
function styling(text: string, file: string): string {
  let out = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
  if (file.endsWith('.svelte')) out = out.replace(/<script\b[\s\S]*?<\/script>/g, '');
  return out;
}

function scan(): Record<string, Counts> {
  const result: Record<string, Counts> = {};
  for (const full of styleFiles(src)) {
    const rel = path.relative(src, full).split(path.sep).join('/');
    if (rel === TOKENS) continue;
    const text = styling(readFileSync(full, 'utf8'), rel);
    const counts: Counts = {};
    for (const m of METRICS) {
      const n = text.match(m.re)?.length ?? 0;
      if (n) counts[m.name] = n;
    }
    if (Object.keys(counts).length) result[rel] = counts;
  }
  return result;
}

const sorted = (o: Record<string, Counts>) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

describe('design tokens', () => {
  it('never adds a literal colour, font size or z-index past the baseline', () => {
    const current = scan();
    let baseline: Record<string, Counts> = JSON.parse(readFileSync(BASELINE, 'utf8'));

    if (process.env.UPDATE_TOKEN_BASELINE) {
      // Only ever lowers: a count above the baseline still fails below.
      const next: Record<string, Counts> = {};
      for (const [file, allowed] of Object.entries(baseline)) {
        const counts: Counts = {};
        for (const m of METRICS) {
          const n = Math.min(allowed[m.name] ?? 0, current[file]?.[m.name] ?? 0);
          if (n) counts[m.name] = n;
        }
        if (Object.keys(counts).length) next[file] = counts;
      }
      writeFileSync(BASELINE, JSON.stringify(sorted(next), null, 2) + '\n');
      baseline = next;
    }

    const over: string[] = [];
    for (const [file, counts] of Object.entries(current)) {
      for (const m of METRICS) {
        const n = counts[m.name] ?? 0;
        const allowed = baseline[file]?.[m.name] ?? 0;
        if (n > allowed) over.push(`${file}: ${n} × ${m.what}, baseline allows ${allowed} -> use ${m.use}`);
      }
    }
    expect(over, 'Use tokens from lib/theme/tokens.css instead (see lib/ui/README.md, "Tokens")').toEqual([]);
  }, 60_000);

  it('keeps every colour token defined once, in tokens.css', () => {
    const tokens = readFileSync(path.resolve(src, TOKENS), 'utf8');
    const defined = [...tokens.matchAll(/^\s*(--[a-z0-9-]+):/gm)].map((m) => m[1]);
    expect(new Set(defined).size, 'a token is defined twice in tokens.css').toBe(defined.length);
    // Nowhere else may (re)define a token from tokens.css: one place says what the colours are.
    const elsewhere: string[] = [];
    for (const full of styleFiles(src)) {
      const rel = path.relative(src, full).split(path.sep).join('/');
      if (rel === TOKENS) continue;
      const text = styling(readFileSync(full, 'utf8'), rel);
      for (const name of defined) if (new RegExp(`(?:^|[;{\\s])${name}\\s*:`).test(text)) elsewhere.push(`${rel}: ${name}`);
    }
    expect(elsewhere).toEqual([]);
  });
});
