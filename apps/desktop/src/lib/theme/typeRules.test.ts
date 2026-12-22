import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return statSync(full).isDirectory() ? files(full) : /\.(svelte|css)$/.test(full) ? [full] : [];
});

/** ADR-0030: names, labels and buttons are sentence case in the reading face; only the wordmark is set in capitals. */
it('sets no text in capitals and spaces no letters out, but for the wordmark', () => {
  const found: string[] = [];
  for (const file of files(lib)) {
    const css = file.endsWith('.css') ? readFileSync(file, 'utf8') : (readFileSync(file, 'utf8').match(/<style[^>]*>[\s\S]*<\/style>/)?.[0] ?? '');
    for (const [, selector, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      // The wordmark, and the dots that draw a Markdown indent.
      if (/hl-brand|md-indent/.test(selector!)) continue;
      if (/text-transform:\s*uppercase|letter-spacing:\s*0?\.\d*[1-9]/.test(body!)) found.push(`${path.relative(lib, file)}: ${selector!.trim()}`);
    }
  }
  expect(found).toEqual([]);
});
