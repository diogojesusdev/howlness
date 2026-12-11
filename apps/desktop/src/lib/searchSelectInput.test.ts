import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('SearchSelect filter input', () => {
  const source = readFileSync(new URL('./components/SearchSelect.svelte', import.meta.url), 'utf8');

  it('reports the text the user typed, not the bound query that may still be one keystroke behind', () => {
    expect(source).toMatch(/oninput=\{\(event\) => \{[^}]*onsearch\?\.\(event\.currentTarget\.value\)/);
    expect(source).not.toMatch(/onsearch\?\.\(query\)/);
  });
});
