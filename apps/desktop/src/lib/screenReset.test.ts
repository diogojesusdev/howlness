import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The Files and Notes screens are rendered through `Lazy`, whose props object is rebuilt whenever the page re-renders
 * (the window regaining focus refreshes the state). An effect that reads the `scopeId` prop itself runs again each
 * time and resets the pane: the open file closed and the note reloaded. Their reset effects must track a derived
 * string, which only changes with the folder.
 */
describe('screens that reset on a folder change', () => {
  for (const file of ['components/Artifacts.svelte', 'components/Notes.svelte']) {
    it(`${file} tracks the folder through a derived value`, () => {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
      expect(source).toContain('const folderKey = $derived(scopeId);');
      expect(source).toMatch(/\$effect\(\(\) => \{\s*void folderKey;/);
      expect(source).not.toMatch(/\$effect\(\(\) => \{\s*void scopeId;/);
    });
  }
});
