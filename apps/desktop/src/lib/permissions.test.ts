import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { APPROVAL_MODES } from './permissions';

/** The words once said that "Safe" lets edits run, which the engine never did. Reads are what it lets through. */
it('says for each mode what the engine does', () => {
  expect(APPROVAL_MODES.map((item) => item.value)).toEqual(['ask', 'safe', 'auto', 'all']);
  const reads = APPROVAL_MODES.find((item) => item.value === 'safe')!;
  expect(reads.hint).toMatch(/reads and searches run/i);
  expect(reads.hint).toMatch(/writes.*ask first/i);
  for (const file of ['./components/Pickers.svelte', './components/SettingsPage.svelte']) expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toContain('APPROVAL_MODES');
});
