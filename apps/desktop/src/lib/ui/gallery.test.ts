import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

/** A control nobody can find gets built a second time: each one is in the README and on the gallery page. */
it('shows and documents every control of the kit', () => {
  const names = [...read('./index.ts').matchAll(/\bdefault as (\w+)/g)].map((match) => match[1]!).filter((name) => name !== 'ConfirmHost');
  expect(names.length).toBeGreaterThan(20);
  const gallery = read('../../kit/Gallery.svelte');
  const readme = read('./README.md');
  expect(names.filter((name) => !gallery.includes(`<${name}`)), 'add it to src/kit/Gallery.svelte').toEqual([]);
  expect(names.filter((name) => !readme.includes(`\`${name}\``)), 'document it in lib/ui/README.md').toEqual([]);
});
