import { describe, expect, it } from 'vitest';
import { markOfStatus, parsePatch } from './fileDiff';

describe('markOfStatus', () => {
  it('names the change git status means', () => {
    expect(markOfStatus('??')).toBe('A');
    expect(markOfStatus('A')).toBe('A');
    expect(markOfStatus('D')).toBe('D');
    expect(markOfStatus('M')).toBe('M');
    expect(markOfStatus('R')).toBe('M');
  });
});

describe('parsePatch', () => {
  it('numbers context, added and removed lines from the hunk header', () => {
    const rows = parsePatch('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -3,2 +3,2 @@ fn\n keep\n-old\n+new\n');
    expect(rows.map((row) => row.kind)).toEqual(['hunk', 'ctx', 'del', 'add']);
    expect(rows[1]).toMatchObject({ text: 'keep', oldLine: 3, newLine: 3 });
    expect(rows[2]).toMatchObject({ text: 'old', oldLine: 4 });
    expect(rows[3]).toMatchObject({ text: 'new', newLine: 4 });
  });

  it('says so for a binary file and is empty for no patch', () => {
    expect(parsePatch('Binary files a/x and b/x differ\n')[0]?.kind).toBe('note');
    expect(parsePatch('')).toEqual([]);
  });
});
