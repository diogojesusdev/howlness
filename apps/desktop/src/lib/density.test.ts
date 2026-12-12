import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { isQuietItem, liveActivity, parseDensity, readsLabel, readsPreview, stepRows, toolActivity, type Density } from './density';

const at = '2026-01-01T00:00:00Z';
let n = 0;
const tool = (name: string, args: unknown = {}, extra: Partial<Extract<TimelineItem, { kind: 'tool' }>> = {}): Extract<TimelineItem, { kind: 'tool' }> =>
  ({ kind: 'tool', id: `t${(n += 1)}`, at, callId: name, name, title: '', args, resultText: 'ok', ok: true, ...extra });
const next: TimelineItem = { kind: 'next', id: 'n', at, steps: [{ label: 'Go', action: { kind: 'send_prompt', prompt: 'go' } }] } as TimelineItem;
const thinking: TimelineItem = { kind: 'thinking', id: 'th', at, text: 'hm' };

describe('parseDensity', () => {
  it('maps the older stored values onto the new steps', () => {
    expect(parseDensity('quiet')).toBe('focus');
    expect(parseDensity('normal')).toBe('steps');
    expect(parseDensity('verbose')).toBe('full');
    expect(parseDensity('detailed')).toBe('full');
    expect(parseDensity('focus')).toBe('focus');
    expect(parseDensity(null)).toBe('steps');
    expect(parseDensity(null, true)).toBe('full');
  });
});

describe('isQuietItem', () => {
  it('drops only reasoning and compactions below full, and never a tool call', () => {
    for (const density of ['focus', 'steps'] as Density[]) {
      expect(isQuietItem(thinking, density)).toBe(true);
      expect(isQuietItem({ kind: 'compaction', id: 'c', at }, density)).toBe(true);
      expect(isQuietItem(tool('read'), density)).toBe(false);
      expect(isQuietItem(next, density)).toBe(false);
    }
    expect(isQuietItem(thinking, 'full')).toBe(false);
  });
});

describe('stepRows', () => {
  const rows = (items: TimelineItem[], density: Density) => stepRows(items, density).map((row) => (row.kind === 'item' ? row.item.kind : `reads:${row.tools.length}`));

  it('merges runs of successful reads into one row, and leaves a lone read alone', () => {
    expect(rows([tool('read'), tool('grep'), tool('read'), tool('bash'), tool('read')], 'steps')).toEqual(['reads:3', 'tool', 'tool']);
  });

  it('never merges failed, pending or session reads, nor anything in full', () => {
    const failed = tool('read', {}, { ok: false });
    const pending = tool('read', {}, { ok: undefined, resultText: undefined });
    const session = tool('read_session', { session_id: 'abc-123' });
    expect(rows([failed, pending, session, tool('read')], 'steps')).toEqual(['tool', 'tool', 'tool', 'tool']);
    expect(rows([tool('read'), tool('read')], 'full')).toEqual(['tool', 'tool']);
  });

  it('labels a merged run', () => {
    const run = [tool('read', { path: 'a/b/one.ts' }), tool('read', { path: 'two.ts' }), tool('grep', { pattern: 'x' }), tool('read', { path: 'three.ts' })];
    expect(readsLabel(run)).toBe('Read 3 files, ran 1 search');
    expect(readsPreview(run, 2)).toBe('one.ts, two.ts, +2');
  });
});

describe('liveActivity', () => {
  const idle = { running: true, replying: false, thinking: false };

  it('is null when nothing runs', () => {
    expect(liveActivity([], { ...idle, running: false })).toBeNull();
  });

  it('names the newest running tool, then the reply, then the reasoning', () => {
    const run = tool('bash', { command: 'npm run check\nmore' }, { ok: undefined, resultText: undefined });
    expect(liveActivity([run], idle)?.label).toBe('Running npm run check');
    expect(liveActivity([tool('read')], { ...idle, replying: true })?.label).toBe('Writing the reply');
    expect(liveActivity([], { ...idle, thinking: true })?.label).toBe('Thinking');
    expect(liveActivity([], idle)?.label).toBe('Working');
  });

  it('ignores tools of an earlier turn', () => {
    const old = tool('bash', {}, { ok: undefined, resultText: undefined });
    expect(liveActivity([old, { kind: 'user', id: 'u', at, text: 'go' }], idle)?.label).toBe('Working');
  });

  it('says what a file tool touches by its file name', () => {
    expect(toolActivity(tool('edit', { path: 'apps/desktop/src/x.ts' }))).toBe('Editing x.ts');
  });
});
