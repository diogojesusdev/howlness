import { describe, expect, it } from 'vitest';
import { fullFileDiff, highlightDiff, markOfStatus, parsePatch } from './fileDiff';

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

describe('parsePatch blank context', () => {
  it('reads an empty line inside a hunk as context, so the numbers after it stay right', () => {
    const rows = parsePatch('@@ -1,3 +1,3 @@\n a\n\n-b\n+c\n');
    expect(rows.map((row) => row.kind)).toEqual(['hunk', 'ctx', 'ctx', 'del', 'add']);
    expect(rows[4]).toMatchObject({ text: 'c', newLine: 3 });
  });
});

describe('highlightDiff', () => {
  it('colours both sides of a Java patch and keeps hunk headers plain', () => {
    const rows = parsePatch('@@ -1,2 +1,2 @@\n import java.util.List;\n-private int a = 1;\n+private String a = "x";\n');
    const html = highlightDiff(rows, 'src/Main.java');
    expect(html[0]).toBe('@@ -1,2 +1,2 @@');
    expect(html[1]).toContain('hljs-keyword');
    expect(html[2]).toContain('hljs-');
    expect(html[3]).toContain('hljs-string');
  });

  describe('fullFileDiff', () => {
    it('fills unchanged lines before, between and after multiple hunks', () => {
      const patch = '@@ -2,2 +2,2 @@\n two\n-old\n+new\n@@ -7 +7,2 @@\n seven\n+added\n';
      const result = fullFileDiff('one\ntwo\nnew\nfour\nfive\nsix\nseven\nadded\neight\n', patch);
      expect(result.matched).toBe(true);
      expect(result.rows.map((row) => [row.kind, row.text, row.oldLine, row.newLine])).toEqual([
        ['ctx', 'one', 1, 1], ['ctx', 'two', 2, 2], ['del', 'old', 3, undefined], ['add', 'new', undefined, 3],
        ['ctx', 'four', 4, 4], ['ctx', 'five', 5, 5], ['ctx', 'six', 6, 6], ['ctx', 'seven', 7, 7],
        ['add', 'added', undefined, 8], ['ctx', 'eight', 8, 9],
      ]);
    });

    it('handles additions, deletions and empty files at the edges', () => {
      expect(fullFileDiff('new\n', '@@ -0,0 +1 @@\n+new\n').rows).toEqual([{ kind: 'add', text: 'new', newLine: 1 }]);
      expect(fullFileDiff('', '@@ -1 +0,0 @@\n-old\n').rows).toEqual([{ kind: 'del', text: 'old', oldLine: 1 }]);
      expect(fullFileDiff('one\nend\n', '@@ -1,0 +2 @@\n+end\n').rows).toEqual([
        { kind: 'ctx', text: 'one', oldLine: 1, newLine: 1 }, { kind: 'add', text: 'end', newLine: 2 },
      ]);
    });

    it('keeps old and new line numbers aligned after a deletion before another hunk', () => {
      const result = fullFileDiff('a\nc\nd\ne\nf\nG\nh\n', '@@ -1,2 +1 @@\n a\n-b\n@@ -7 +6 @@\n-g\n+G\n');
      expect(result.matched).toBe(true);
      expect(result.rows.find((row) => row.text === 'f')).toMatchObject({ oldLine: 6, newLine: 5 });
      expect(result.rows.at(-1)).toMatchObject({ text: 'h', oldLine: 8, newLine: 7 });
    });

    it('shows the current content without misleading changes when the patch is stale', () => {
      const result = fullFileDiff('one\nchanged again\n', '@@ -2 +2 @@\n-old\n+new\n');
      expect(result.matched).toBe(false);
      expect(result.rows.map((row) => [row.kind, row.text])).toEqual([['ctx', 'one'], ['ctx', 'changed again']]);
    });

    it('handles CRLF content and a missing final newline', () => {
      const result = fullFileDiff('first\r\nnew', '@@ -2 +2 @@\n-old\n+new\n\\ No newline at end of file\n');
      expect(result.matched).toBe(true);
      expect(result.rows.map((row) => row.kind)).toEqual(['ctx', 'del', 'add', 'note']);
    });
  });

  it('escapes text it cannot colour', () => {
    const rows = parsePatch('@@ -1 +1 @@\n-<a>\n+<b>\n');
    expect(highlightDiff(rows, 'notes.unknown')).toEqual(['@@ -1 +1 @@', '&lt;a&gt;', '&lt;b&gt;']);
  });
});
