import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACTIONS, actionOf, iconFits } from './actions';
import { kitTags, leadIcon, shownWords, textAttr } from './kitTags';

const lib = path.dirname(fileURLToPath(import.meta.url));
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return statSync(full).isDirectory() ? files(full) : full.endsWith('.svelte') ? [full] : [];
});

describe('the action list', () => {
  it('finds the action behind a label', () => {
    expect(actionOf('Delete…')).toBe('delete');
    expect(actionOf('Open PR #3 on GitHub')).toBe('open-github');
    expect(actionOf('Discard changes in a.ts')).toBe('discard');
    expect(actionOf('Stop tracking #3')).toBeNull();
    expect(iconFits('Delete…', 'x')).toBe(false);
    expect(iconFits('Reset to defaults', 'rotate-cw')).toBe(false);
  });

  it('gives every button that names an action the icon of that action', () => {
    const wrong: string[] = [];
    for (const file of files(lib)) {
      const rel = path.relative(lib, file).split(path.sep).join('/');
      for (const { tag, open, body, line } of kitTags(readFileSync(file, 'utf8'), ['Button', 'IconButton', 'MenuItem'])) {
        const label = tag === 'IconButton' ? textAttr(open, 'label') : shownWords(body);
        if (!label) continue;
        const named = textAttr(open, 'action');
        const icon = textAttr(open, 'icon') ?? (named ? ACTIONS[named as keyof typeof ACTIONS]?.icon : leadIcon(body));
        if (icon && !iconFits(label, icon)) wrong.push(`${rel}:${line} "${label}" shows ${icon}, not ${ACTIONS[actionOf(label)!].icon}`);
      }
    }
    expect(wrong, 'Use action="…" from lib/actions.ts, or add the action there').toEqual([]);
  }, 60_000);
});
