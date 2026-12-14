import { describe, expect, it, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ api: { get } }));

import { clampRange, readSnippet, splitHighlighted, textLines } from './fileSnippet';

describe('readSnippet', () => {
  it('shows a file a session linked from its own state folder as an artifact', async () => {
    get.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/sessions/s1/linked-file')) return { content: '# Summary\nbody', binary: false, title: 'OPENSPEC SUMMARY', artifact: { id: 'a1' } };
      throw new Error('file not found');
    });
    const read = await readSnippet('/api/scopes/sc1', 'files/OPENSPEC_SUMMARY.md', null, null, null, '/api/sessions/s1/linked-file');
    expect(read).toMatchObject({ status: 'ok', lines: ['# Summary', 'body'], artifact: { title: 'OPENSPEC SUMMARY', id: 'a1' } });
  });
  it('still says not found when nothing has the file', async () => {
    get.mockRejectedValue(new Error('file not found'));
    const read = await readSnippet('/api/scopes/sc1', 'files/gone.md', null, null, null, '/api/sessions/s1/linked-file');
    expect(read).toMatchObject({ status: 'error', message: 'File not found.' });
  });
});

describe('clampRange', () => {
  it('takes the whole file without a range and one line without an end', () => {
    expect(clampRange(10, null, null)).toEqual({ from: 1, to: 10, clamped: false });
    expect(clampRange(10, 4, null)).toEqual({ from: 4, to: 4, clamped: false });
  });
  it('clamps an end past the file and flags it', () => {
    expect(clampRange(10, 8, 40)).toEqual({ from: 8, to: 10, clamped: true });
  });
  it('has nothing to show when the start is past the end', () => {
    expect(clampRange(10, 11, 12)).toBeNull();
    expect(clampRange(0, 3, 4)).toBeNull();
  });
  it('fixes a start below 1 and an end before the start', () => {
    expect(clampRange(10, 0, 3)).toEqual({ from: 1, to: 3, clamped: false });
    expect(clampRange(10, 5, 2)).toEqual({ from: 5, to: 5, clamped: false });
  });
});

describe('textLines', () => {
  it('does not count the newline that ends a file', () => {
    expect(textLines('a\nb\n')).toEqual(['a', 'b']);
    expect(textLines('a\r\nb')).toEqual(['a', 'b']);
  });
});

describe('splitHighlighted', () => {
  it('closes and reopens a span that runs over a line break', () => {
    expect(splitHighlighted('<span class="c">a\nb</span>\nc')).toEqual(['<span class="c">a</span>', '<span class="c">b</span>', 'c']);
  });
});
