import { describe, expect, it } from 'vitest';
import type { HookOutcomeKind, TimelineItem } from '@howlness/protocol';
import { isQuietItem, liveActivity, liveSteps, parseDensity, readsLabel, readsPreview, stepRows, toolActivity, type Density } from './density';

const at = '2026-01-01T00:00:00Z';
let n = 0;
const tool = (name: string, args: unknown = {}, extra: Partial<Extract<TimelineItem, { kind: 'tool' }>> = {}): Extract<TimelineItem, { kind: 'tool' }> =>
  ({ kind: 'tool', id: `t${(n += 1)}`, at, callId: name, name, title: '', args, resultText: 'ok', ok: true, ...extra });
const next: TimelineItem = { kind: 'next', id: 'n', at, steps: [{ label: 'Go', action: { kind: 'send_prompt', prompt: 'go' } }] } as TimelineItem;
const thinking: TimelineItem = { kind: 'thinking', id: 'th', at, text: 'hm' };
const hook = (
  outcomes: Array<HookOutcomeKind | 'running'>,
  extra: Partial<Extract<TimelineItem, { kind: 'hook' }>> = {},
): Extract<TimelineItem, { kind: 'hook' }> => ({
  kind: 'hook',
  id: `h${(n += 1)}`,
  at,
  trigger: 'before-tool-call',
  runs: outcomes.map((outcome) => ({
    runId: `r${(n += 1)}`, hookId: 'secret-guard', name: 'Secret guard', trigger: 'before-tool-call' as const,
    outcome: outcome === 'running' ? 'nothing' as const : outcome,
    state: outcome === 'running' ? 'running' as const : 'done' as const,
    durationMs: 1200, at,
  })),
  ...extra,
});

describe('parseDensity', () => {
  it('maps the older stored values onto the two levels', () => {
    expect(parseDensity('quiet')).toBe('focus');
    expect(parseDensity('normal')).toBe('full');
    expect(parseDensity('steps')).toBe('full');
    expect(parseDensity('verbose')).toBe('full');
    expect(parseDensity('detailed')).toBe('full');
    expect(parseDensity('focus')).toBe('focus');
    expect(parseDensity(null)).toBe('focus');
    expect(parseDensity(null, true)).toBe('full');
  });
});

describe('isQuietItem', () => {
  it('drops reasoning, compactions and hook rows with nothing to answer for below full, and never a tool call', () => {
    for (const density of ['focus'] as Density[]) {
      expect(isQuietItem(thinking, density)).toBe(true);
      expect(isQuietItem({ kind: 'compaction', id: 'c', at }, density)).toBe(true);
      for (const outcome of ['nothing', 'allowed', 'noted', 'acted', 'changed', 'rewritten', 'skipped'] as HookOutcomeKind[]) {
        expect(isQuietItem(hook([outcome]), density)).toBe(true);
        expect(isQuietItem(hook(['nothing', outcome]), density)).toBe(true);
      }
      expect(isQuietItem(tool('read'), density)).toBe(false);
      expect(isQuietItem(next, density)).toBe(false);
    }
    expect(isQuietItem(thinking, 'full')).toBe(false);
    for (const outcome of ['nothing', 'noted', 'denied'] as HookOutcomeKind[]) expect(isQuietItem(hook([outcome]), 'full')).toBe(false);
  });

  it('keeps every hook row that refused, broke, sent work back, asked the user or is still running', () => {
    for (const outcome of ['denied', 'failed', 'redo', 'asked'] as HookOutcomeKind[]) {
      expect(isQuietItem(hook([outcome]), 'focus')).toBe(false);
      expect(isQuietItem(hook(['nothing', outcome]), 'focus')).toBe(false);
      expect(isQuietItem(hook([outcome, 'noted']), 'focus')).toBe(false);
    }
    expect(isQuietItem(hook(['running']), 'focus')).toBe(false);
    expect(isQuietItem(hook(['noted', 'running']), 'focus')).toBe(false);
  });
});

describe('stepRows', () => {
  const rows = (items: TimelineItem[], density: Density) => stepRows(items, density).map((row) => (row.kind === 'item' ? row.item.kind : `reads:${row.tools.length}`));

  it('merges runs of successful reads into one row, and leaves a lone read alone', () => {
    expect(rows([tool('read'), tool('grep'), tool('read'), tool('bash'), tool('read')], 'focus')).toEqual(['reads:3', 'tool', 'tool']);
  });

  it('never merges failed, pending or session reads, nor anything in full', () => {
    const failed = tool('read', {}, { ok: false });
    const pending = tool('read', {}, { ok: undefined, resultText: undefined });
    const session = tool('read_session', { session_id: 'abc-123' });
    expect(rows([failed, pending, session, tool('read')], 'focus')).toEqual(['tool', 'tool', 'tool', 'tool']);
    expect(rows([tool('read'), tool('read')], 'full')).toEqual(['tool', 'tool']);
  });

  it('merges consecutive calls of the same kind (commands, edits), and never mixes kinds', () => {
    expect(rows([tool('bash'), tool('bash'), tool('bash'), tool('edit'), tool('apply_patch'), tool('bash')], 'focus')).toEqual(['reads:3', 'reads:2', 'tool']);
    expect(rows([tool('bash'), tool('read'), tool('bash')], 'focus')).toEqual(['tool', 'tool', 'tool']);
    expect(rows([tool('bash'), tool('bash')], 'full')).toEqual(['tool', 'tool']);
  });

  it('labels a merged run', () => {
    expect(readsLabel([tool('bash'), tool('bash')], 'run')).toBe('Ran 2 commands');
    expect(readsLabel([tool('edit'), tool('edit'), tool('edit')], 'edit')).toBe('Edited 3 files');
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

  it('names the running call, so the strip can stay quiet while its card is on screen', () => {
    const run = tool('bash', { command: 'npm run check' }, { ok: undefined, resultText: undefined });
    expect(liveActivity([run], idle)).toMatchObject({ label: 'Running npm run check', toolId: run.id });
  });

  it('ignores tools of an earlier turn', () => {
    const old = tool('bash', {}, { ok: undefined, resultText: undefined });
    expect(liveActivity([old, { kind: 'user', id: 'u', at, text: 'go' }], idle)?.label).toBe('Working');
  });

  it('says what a file tool touches by its file name', () => {
    expect(toolActivity(tool('edit', { path: 'apps/desktop/src/x.ts' }))).toBe('Editing x.ts');
  });
});

describe('liveSteps', () => {
  const user: TimelineItem = { kind: 'user', id: 'u', at, text: 'go' };
  const think = (text: string): TimelineItem => ({ kind: 'thinking', id: `th${(n += 1)}`, at, text });
  const note = (text: string): TimelineItem => ({ kind: 'assistant', id: `a${(n += 1)}`, at, text });
  const read = tool('read', { path: 'a/b/x.ts' });
  /** `drawn` is the calls an open group shows in the thread; empty means the reader folded it. */
  const rows = (timeline: TimelineItem[], drawn: string[] = [], thought = '') =>
    liveSteps(timeline, thought, { drawnTools: new Set(drawn) }).steps.map((step) => `${step.kind}:${step.text}`);

  it('lists only the running turn, one line each, with the streaming thought newest', () => {
    const old = tool('bash', { command: 'old' });
    const run = tool('bash', { command: 'npm run check' }, { ok: undefined, resultText: undefined });
    const out = liveSteps([old, user, think('Look at the tests\nthen more'), note('Now the fix.'), read, run], 'first\nStill working it out', { drawnTools: new Set() });
    expect(out.steps.map((step) => `${step.kind}:${step.text}`)).toEqual([
      'note:Now the fix.', 'tool:read x.ts', 'tool:bash npm run check', 'thought:Still working it out',
    ]);
    expect(out.steps.map((step) => step.state)).toEqual([undefined, 'ok', 'running', 'running']);
    expect(out.earlier).toBe(1);
  });

  it('leaves a tool call out while its group is open, and keeps it once the group is folded', () => {
    const pending = tool('bash', { command: 'npm run check' }, { ok: undefined, resultText: undefined });
    const turn = [user, think('Checking'), read, pending];
    expect(rows(turn, [read.id, pending.id])).toEqual(['thought:Checking']);
    expect(rows(turn)).toEqual(['thought:Checking', 'tool:read x.ts', 'tool:bash npm run check']);
  });

  it('keeps reasoning and notes in the strip at every density', () => {
    const turn = [user, think('Checking'), read, note('The fix is clear.')];
    expect(rows(turn, [read.id])).toEqual(['thought:Checking', 'note:The fix is clear.']);
    expect(rows(turn)).toEqual(['thought:Checking', 'tool:read x.ts', 'note:The fix is clear.']);
  });

  it('always ends with the streaming thought, and marks a failed tool call', () => {
    const failed = tool('bash', { command: 'x' }, { ok: false });
    expect(rows([user, failed], [failed.id], 'Still going')).toEqual(['thought:Still going']);
    expect(liveSteps([user, failed], '', { drawnTools: new Set() }).steps[0].state).toBe('failed');
  });
});
