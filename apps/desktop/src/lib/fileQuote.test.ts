import { describe, expect, it } from 'vitest';
import {
  ARTIFACT_QUOTE_LIMIT, SNIPPET_LIMIT, artifactQuote, artifactRefOf, artifactSelectionQuote, artifactSnapshot, fileQuote, findLines,
  lineRange, linesQuote, quoteLabel,
} from './fileQuote';

const SOURCE = 'one\ntwo\nthree\nfour\n';

describe('file quotes', () => {
  it('names a whole file', () => {
    expect(fileQuote('src/a.ts')).toBe('File `src/a.ts`');
  });

  it('carries the selected lines in a fence', () => {
    expect(linesQuote('a.txt', SOURCE, 2, 3)).toBe('File `a.txt`, lines 2–3:\n```\ntwo\nthree\n```');
    expect(linesQuote('a.txt', SOURCE, 3, 3)).toBe('File `a.txt`, line 3:\n```\nthree\n```');
  });

  it('uses a longer fence when the lines hold one', () => {
    expect(linesQuote('a.md', 'x\n```js\ny\n```', 1, 4)).toContain('````\nx\n```js');
  });

  it('names the range only when the lines are too long to send', () => {
    const big = `${'x'.repeat(SNIPPET_LIMIT)}\nend`;
    expect(linesQuote('big.txt', big, 1, 2)).toBe('File `big.txt`, lines 1–2 (read them from the file)');
  });

  it('turns a selection into lines', () => {
    expect(lineRange(SOURCE, 0, 3)).toEqual({ start: 1, end: 1 });
    expect(lineRange(SOURCE, 4, 13)).toEqual({ start: 2, end: 3 });
    // A selection that ends at the start of a line (a triple-click) does not count that line.
    expect(lineRange(SOURCE, 4, 8)).toEqual({ start: 2, end: 2 });
    expect(lineRange(SOURCE, 13, 4)).toEqual({ start: 2, end: 3 });
  });

  it('finds rendered text in the source', () => {
    const md = '# Title\n\nSome **bold** text\nand more\n';
    expect(findLines(md, 'Title\nSome')).toEqual({ start: 1, end: 3 });
    expect(findLines(md, 'and more')).toEqual({ start: 4, end: 4 });
    expect(findLines(md, 'Some bold text')).toBeNull();
    expect(findLines(md, '  \n')).toBeNull();
  });

  it('labels file quotes for the composer', () => {
    expect(quoteLabel('File `a.ts`')).toEqual({ file: true, label: 'a.ts' });
    expect(quoteLabel('File `a.ts`, lines 2–3:\n```\ntwo\n```')).toEqual({ file: true, label: 'a.ts, lines 2–3' });
    expect(quoteLabel('plain words')).toEqual({ file: false, label: 'plain words' });
  });
});

describe('artifact quotes', () => {
  const artifact = { id: 'a1', title: 'Icon `concepts`', kind: 'markdown', filename: 'icons.md' };

  it('round-trips a whole-artifact reference and a selection', () => {
    expect(artifactRefOf(artifactQuote(artifact))).toEqual({ id: 'a1', title: "Icon 'concepts'", snippet: false });
    const selection = artifactSelectionQuote(artifact, ' the wolf ');
    expect(artifactRefOf(selection)).toEqual({ id: 'a1', title: "Icon 'concepts'", snippet: true });
    expect(quoteLabel(selection)).toEqual({ file: false, artifact: true, label: "Icon 'concepts' (selection)" });
  });

  it('keeps a multi-line passage as a snippet, not a whole-artifact reference', () => {
    const selected = artifactSelectionQuote(artifact, '  First line\n  Second line with `code`\nThird line  ');
    expect(selected).toBe("Artifact `Icon 'concepts'` (howlness:artifact/a1), selection:\n```\nFirst line\n  Second line with `code`\nThird line\n```");
    expect(artifactRefOf(selected)?.snippet).toBe(true);
  });

  it('clips long selected text while keeping its quote fence closed', () => {
    const selected = artifactSelectionQuote(artifact, 'x'.repeat(SNIPPET_LIMIT + 1));
    expect(selected).toContain(`${'x'.repeat(SNIPPET_LIMIT)}…\n\`\`\``);
    expect(artifactRefOf(selected)?.snippet).toBe(true);
  });

  it('snapshots the text when sent, or says how to read it', () => {
    expect(artifactSnapshot({ artifact, content: '# Hi', binary: false, truncated: false })).toContain('as it was when this message was sent:\n```\n# Hi');
    expect(artifactSnapshot({ artifact, content: 'x'.repeat(ARTIFACT_QUOTE_LIMIT + 1), binary: false, truncated: false })).toContain('read_artifacts');
    expect(artifactSnapshot({ artifact: { ...artifact, kind: 'image' }, content: '', binary: true, truncated: false })).toContain('an image');
    expect(artifactSnapshot({ artifact, content: '', binary: false, truncated: false, missing: true })).toContain('missing');
  });
});
