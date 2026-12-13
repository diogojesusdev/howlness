import { describe, expect, it } from 'vitest';
import { highlightDiff, markOfStatus, parsePatch } from './fileDiff';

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

  it('escapes text it cannot colour', () => {
    const rows = parsePatch('@@ -1 +1 @@\n-<a>\n+<b>\n');
    expect(highlightDiff(rows, 'notes.unknown')).toEqual(['@@ -1 +1 @@', '&lt;a&gt;', '&lt;b&gt;']);
  });
});
