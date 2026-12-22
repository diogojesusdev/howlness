import { describe, expect, it } from 'vitest';
import { commentRanges, fileTextQuote, selectionQuotes, type PickedLine } from './selectionQuote';

const line = (newLine: number | null, text: string, over: Partial<PickedLine> = {}): PickedLine => ({
  path: 'src/a.ts', kind: 'ctx', oldLine: newLine, newLine, text, ...over,
});

describe('selectionQuotes', () => {
  it('names the lines of what was selected', () => {
    expect(selectionQuotes([line(4, 'const a'), line(5, '= 1;')], 'abcdef0123')).toEqual(['src/a.ts:4-5 @ abcdef0\n\nconst a\n= 1;']);
    expect(selectionQuotes([line(4, 'const a')])).toEqual(['src/a.ts:4\n\nconst a']);
  });

  it('drops the lines a drag only touched, keeping blank ones between', () => {
    expect(selectionQuotes([line(1, ''), line(2, 'a'), line(3, ''), line(4, 'b'), line(5, '')])).toEqual(['src/a.ts:2-4\n\na\n\nb']);
    expect(selectionQuotes([line(1, '')])).toEqual([]);
  });

  it('marks removed lines, and numbers a removed-only selection as the old file had it', () => {
    const gone = line(null, 'old', { kind: 'del', oldLine: 7 });
    expect(selectionQuotes([gone, line(7, 'new', { kind: 'add', oldLine: null })])).toEqual(['src/a.ts:7\n\n-old\n+new']);
    expect(selectionQuotes([gone])).toEqual(['src/a.ts:7 (removed lines)\n\n-old']);
  });

  it('makes one quote per file, and clips a long one', () => {
    expect(selectionQuotes([line(1, 'a'), line(2, 'b', { path: 'src/b.ts' })])).toHaveLength(2);
    expect(selectionQuotes([line(1, 'x'.repeat(5000))])[0]).toHaveLength(4001);
    expect(fileTextQuote('src/a.ts', ' why? ')).toBe('src/a.ts\n\nwhy?');
  });
});

describe('commentRanges', () => {
  it('spans the new lines of a selection, without removed ones or an untouched end', () => {
    const lines = [line(null, 'gone', { kind: 'del', oldLine: 4 }), line(5, 'a'), line(6, 'b'), line(7, '')];
    expect(commentRanges(lines)).toEqual(new Map([['src/a.ts', [5, 6]]]));
  });

  it('offers nothing for one line or only removed lines', () => {
    expect(commentRanges([line(5, 'a')]).size).toBe(0);
    expect(commentRanges([line(null, 'x', { kind: 'del' }), line(null, 'y', { kind: 'del' })]).size).toBe(0);
  });
});
