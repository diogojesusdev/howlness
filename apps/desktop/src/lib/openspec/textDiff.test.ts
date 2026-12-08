import { describe, expect, it } from 'vitest';
import { collapseRows, lineDiff, numberRows, wordDiff } from './textDiff';

// Ported from MAI Workstation test/specDelta.test.js (text diff part).

describe('wordDiff', () => {
  it('shows the changed words on both lines', () => {
    const words = wordDiff('The system SHALL show the net price.', 'The system SHALL show the net and gross price.');
    expect(words.before.filter((part) => part.changed)).toHaveLength(0);
    expect(words.after.find((part) => part.changed)!.text.trim()).toBe('and gross');
    expect(words.same).toBeGreaterThan(0.7);
  });
});

describe('lineDiff', () => {
  it('pairs a replaced line with its edit and folds long runs of unchanged lines', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'f', 'The system SHALL show the net price.', 'g'].join('\n');
    const after = ['a', 'b', 'c', 'd', 'e', 'f', 'The system SHALL show the gross price.', 'g'].join('\n');
    const rows = lineDiff(before, after);
    expect(rows.filter((row) => row.type !== 'eq').map((row) => row.type)).toEqual(['del', 'add']);
    expect(rows.find((row) => row.type === 'add')!.parts!.some((part) => part.changed && part.text === 'gross')).toBe(true);
    const folded = collapseRows(rows, 1);
    expect(folded.map((row) => row.type)).toEqual(['gap', 'eq', 'del', 'add', 'eq']);
    expect((folded[0] as { count: number }).count).toBe(5);
    expect(lineDiff(null, 'x\ny').map((row) => row.type)).toEqual(['add', 'add']);
  });

  it('numbers old and new lines', () => {
    const rows = numberRows(lineDiff('a\nb', 'a\nc'));
    expect(rows.map((row) => [row.type, row.o ?? null, row.n ?? null])).toEqual([['eq', 1, 1], ['del', 2, null], ['add', null, 2]]);
  });
});
