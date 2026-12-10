import { describe, expect, it } from 'vitest';
import { canEdit, indent, isConflict, lineCount, sameText } from './editing';

describe('indenting in the editor', () => {
  it('inserts the indent at the caret', () => {
    expect(indent('ab', 1, 1)).toEqual({ value: 'a  b', start: 3, end: 3 });
  });

  it('replaces a selection inside one line with the indent', () => {
    expect(indent('abcd', 1, 3)).toEqual({ value: 'a  d', start: 3, end: 3 });
  });

  it('indents every line a multi-line selection touches and keeps them selected', () => {
    const text = 'one\ntwo\nthree';
    const result = indent(text, 1, 6);
    expect(result.value).toBe('  one\n  two\nthree');
    expect(result.value.slice(result.start, result.end)).toBe('ne\n  tw');
  });

  it('does not touch the line after a selection that ends on a newline', () => {
    expect(indent('a\nb\nc', 0, 4).value).toBe('  a\n  b\nc');
  });

  it('outdents lines, by two spaces, one space or a tab', () => {
    expect(indent('  a\n b\n\tc\nd', 0, 10, true).value).toBe('a\nb\nc\nd');
    expect(indent('    x', 4, 4, true)).toEqual({ value: '  x', start: 2, end: 2 });
    expect(indent('x', 1, 1, true)).toEqual({ value: 'x', start: 1, end: 1 });
  });
});

describe('saving rules', () => {
  it('counts lines for the gutter', () => {
    expect(lineCount('')).toBe(1);
    expect(lineCount('a\nb\n')).toBe(3);
  });

  it('tells a conflict from another failure', () => {
    expect(isConflict('The file changed on disk since it was opened (the agent may have written it again).')).toBe(true);
    expect(isConflict('The file is no longer there. It was moved or deleted since it was opened.')).toBe(true);
    expect(isConflict('content must be a string')).toBe(false);
  });

  it('only edits a whole text file that has a version to quote', () => {
    expect(canEdit({ binary: false, truncated: false, etag: 'abc' })).toBe(true);
    expect(canEdit({ binary: true, truncated: false, etag: '' })).toBe(false);
    expect(canEdit({ binary: false, truncated: true, etag: 'abc' })).toBe(false);
    expect(canEdit({ binary: false, truncated: false, missing: true, etag: '' })).toBe(false);
    expect(canEdit({ binary: false, truncated: false })).toBe(false);
    expect(canEdit(null)).toBe(false);
  });

  it('compares text whatever its line endings', () => {
    expect(sameText('a\r\nb', 'a\nb')).toBe(true);
    expect(sameText('a', 'b')).toBe(false);
  });
});
