import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guard for the app's own tooltip. A native `title="…"` on a plain element is the browser's tooltip: slow, unstyled,
 * and it shows beside (or instead of) the app's (`components/Tooltip.svelte`), most often on an icon. New hover text
 * goes in `data-tip="…"` on the element (the app's tooltip reads it and the browser never sees it), or in the `label`
 * of an IconButton / the `title` prop of a kit component (those are not native: they are props, and the kit turns
 * them into `data-tip`).
 *
 * The existing `title=` on plain elements are counted per file in nativeTitle.baseline.json and may only go down:
 * moving one to `data-tip` and running `UPDATE_TITLE_BASELINE=1 npx vitest run src/lib/ui/nativeTitle.test.ts`
 * lowers the number. Never raise it to make this pass.
 */
const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'nativeTitle.baseline.json');

/** A lower-case tag (a plain element, not a component) with a `title=` attribute before the tag closes. */
const NATIVE_TITLE = /<[a-z][a-z0-9-]*\b[^<]*?\stitle=/g;

function svelteFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return svelteFiles(full);
    return full.endsWith('.svelte') ? [full] : [];
  });
}

function count(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const file of [...svelteFiles(lib), path.resolve(lib, '..', 'App.svelte')]) {
    const rel = path.relative(lib, file).split(path.sep).join('/');
    const hits = readFileSync(file, 'utf8').match(NATIVE_TITLE)?.length ?? 0;
    if (hits) found[rel] = hits;
  }
  return Object.fromEntries(Object.entries(found).sort(([a], [b]) => a.localeCompare(b)));
}

describe('native title tooltips', () => {
  it('never adds a native title= on a plain element: use data-tip', () => {
    const now = count();
    if (process.env.UPDATE_TITLE_BASELINE) {
      writeFileSync(BASELINE, `${JSON.stringify(now, null, 2)}\n`);
      return;
    }
    const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, number>;
    const over = Object.entries(now)
      .filter(([file, hits]) => hits > (baseline[file] ?? 0))
      .map(([file, hits]) => `${file}: ${hits} native title= on plain elements, baseline allows ${baseline[file] ?? 0} -> put the text in data-tip="…" instead`);
    expect(over, 'Use the app tooltip (data-tip), not the browser\'s title (see lib/components/Tooltip.svelte)').toEqual([]);
  });
});
