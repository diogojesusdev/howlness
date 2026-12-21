import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ api: { get } }));

import { clampRange, CONTEXT_LINES, highlightLines, readSnippet, splitHighlighted, textLines, windowRange, withContext } from './fileSnippet';

describe('readSnippet', () => {
  it('previews an explicit path from another added folder without looking in the current repo', async () => {
    get.mockImplementation(async (url: string) => {
      expect(url).toContain('/api/scopes/other/referenced-file?path=');
      return { content: 'shared action\ncache', binary: false, unavailable: false, absolutePath: 'C:/shared/action.yml' };
    });
    expect(await readSnippet('/api/scopes/other', 'C:/shared/action.yml', 2, null)).toMatchObject({ status: 'ok', path: 'C:/shared/action.yml', lines: ['cache'] });
  });
  it('does not read unregistered folders automatically or report them as missing', async () => {
    get.mockResolvedValue({ unavailable: true, absolutePath: 'C:/private/action.yml' });
    expect(await readSnippet('/api/scopes/other', 'C:/private/action.yml', null, null)).toMatchObject({ status: 'error', message: 'Preview unavailable: this file is binary, missing, or looks like a credential. Click to open in VS Code.' });
  });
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
  it('finds a shortened path as the one workspace file that ends with it, and not when two do', async () => {
    const files = (paths: string[]) => async (url: string) => {
      if (url.startsWith('/api/scopes/sc2/files?q=')) return { entries: paths.map((path) => ({ path, dir: false })) };
      if (url === `/api/scopes/sc2/file?path=${encodeURIComponent('plugins/core/skills/review/SKILL.md')}`) return { content: '# Review', binary: false };
      throw new Error('file not found');
    };
    get.mockImplementation(files(['plugins/core/skills/review/SKILL.md', 'plugins/core/skills/review/SKILL.md.bak']));
    expect(await readSnippet('/api/scopes/sc2', 'review/SKILL.md', null, null)).toMatchObject({ status: 'ok', path: 'plugins/core/skills/review/SKILL.md', lines: ['# Review'] });
    get.mockImplementation(files(['a/review/SKILL.md', 'b/review/SKILL.md']));
    expect(await readSnippet('/api/scopes/sc3', 'review/SKILL.md', null, null)).toMatchObject({ status: 'error', message: 'File not found.' });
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

describe('the window a hover card draws', () => {
  it('puts context on both sides of the linked lines', () => {
    expect(windowRange(100, 50, 52, 6, 6)).toEqual({ from: 44, to: 58 });
  });
  it('stops at the first and the last line of the file', () => {
    expect(windowRange(100, 2, 3, 6, 6)).toEqual({ from: 1, to: 9 });
    expect(windowRange(100, 97, 99, 6, 6)).toEqual({ from: 91, to: 100 });
    expect(windowRange(100, 99, 99, 6, 6)).toEqual({ from: 93, to: 100 });
  });
  it('shows the whole file when it is smaller than the context, and nothing extra without context', () => {
    expect(windowRange(4, 2, 2, 6, 6)).toEqual({ from: 1, to: 4 });
    expect(windowRange(4, 2, 2, 0, 0)).toEqual({ from: 2, to: 2 });
  });
});

describe('withContext', () => {
  const all = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`);
  const read = { status: 'ok' as const, path: 'a.ts', from: 5, to: 6, total: 12, clamped: false, lines: all.slice(4, 6), all, referenced: { from: 5, to: 6 } };
  it('cuts another block out of the text the read already holds, asking nothing', () => {
    const wide = withContext(read, 2, 2);
    expect([wide.from, wide.to]).toEqual([3, 8]);
    expect(wide.lines).toEqual(all.slice(2, 8));
    expect(wide.all).toBe(read.all);
  });
  it('never widens past the file', () => {
    const wide = withContext(read, 20, 20);
    expect([wide.from, wide.to]).toEqual([1, 12]);
    expect(wide.lines).toHaveLength(12);
  });
  it('returns the same snippet when the window does not change', () => {
    expect(withContext(read, 0, 0)).toBe(read);
  });
});

describe('markdown snippets show numbered source lines', () => {
  it('highlights a markdown file line by line, keeping every line and its text', () => {
    const lines = ['# Title', '', '- [ ] 5.1 Run the checks', 'See `tasks.md` for **details**']; // 4 lines
    const out = highlightLines(lines, 'openspec/changes/archive/2026-12-21-example-change/tasks.md');
    expect(out).toHaveLength(lines.length);
    expect(out[2]).toContain('5.1');
    expect(out[1]).toBe('');
    expect(out.join('\n')).toMatch(/hljs-/);
  });

  it('keeps FileSnippet on numbered source rows for markdown too, never a formatted preview', () => {
    const source = readFileSync(new URL('./components/FileSnippet.svelte', import.meta.url), 'utf8');
    expect(source).not.toContain('Markdown.svelte');
    expect(source).not.toMatch(/fs-prose|fs-md|Markdown/);
    expect(source).toContain('class="fs hljs hl-syntax"');
    expect(source).toContain('<span class="fs-n">{number}</span>');
    expect(source).toContain('class:fs-linked={isLinked(number)}');
  });
});

describe('readSnippet and the context around the range', () => {
  it('reads the linked lines inside a window of context and keeps the referenced range', async () => {
    get.mockResolvedValue({ content: Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join('\n'), binary: false });
    const read = await readSnippet('/api/scopes/context', 'a.ts', 20, 22, null, null, CONTEXT_LINES);
    expect(read).toMatchObject({ status: 'ok', from: 14, to: 28, total: 40, referenced: { from: 20, to: 22 } });
    if (read.status !== 'ok') throw new Error('expected a read');
    expect(read.lines[0]).toBe('line 14');
    expect(read.lines).toHaveLength(15);
  });
  it('clamps the window at the top of the file and keeps the whole text for a later widen', async () => {
    get.mockResolvedValue({ content: 'a\nb\nc', binary: false });
    const read = await readSnippet('/api/scopes/context-top', 'b.ts', 1, 1, null, null, CONTEXT_LINES);
    expect(read).toMatchObject({ from: 1, to: 3, lines: ['a', 'b', 'c'], referenced: { from: 1, to: 1 } });
    if (read.status !== 'ok') throw new Error('expected a read');
    expect(read.all).toEqual(['a', 'b', 'c']);
  });
  it('cuts exactly the range when no context is asked for', async () => {
    get.mockResolvedValue({ content: 'a\nb\nc\nd', binary: false });
    expect(await readSnippet('/api/scopes/context-none', 'c.ts', 2, 3)).toMatchObject({ from: 2, to: 3, lines: ['b', 'c'], referenced: { from: 2, to: 3 } });
  });
});
