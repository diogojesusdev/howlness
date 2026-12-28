import { describe, expect, it } from 'vitest';
import type { HookOutcomeKind, TimelineItem } from '@howlness/protocol';
import { isQuietHook, liveActivity, thoughtLine } from './liveActivity';

const at = '2026-01-01T00:00:00Z';
let n = 0;
const tool = (name: string, args: unknown = {}, extra: Partial<Extract<TimelineItem, { kind: 'tool' }>> = {}): Extract<TimelineItem, { kind: 'tool' }> =>
  ({ kind: 'tool', id: `t${(n += 1)}`, at, callId: name, name, title: '', args, resultText: 'ok', ok: true, ...extra });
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

describe('isQuietHook', () => {
  it('is quiet when every run only passed or reported', () => {
    for (const outcome of ['nothing', 'allowed', 'noted', 'acted', 'changed', 'rewritten', 'skipped'] as HookOutcomeKind[]) expect(isQuietHook(hook(['nothing', outcome]))).toBe(true);
  });

  it('is not while one runs, or when one refused, broke, sent work back or asked the user', () => {
    for (const outcome of ['denied', 'failed', 'redo', 'asked', 'running'] as Array<HookOutcomeKind | 'running'>) expect(isQuietHook(hook(['nothing', outcome]))).toBe(false);
  });
});

describe('thoughtLine', () => {
  it('is the newest line of the reasoning, squeezed', () => {
    expect(thoughtLine('first\n  second   thought \n\n')).toBe('second thought');
    expect(thoughtLine('')).toBe('');
  });
});

describe('liveActivity', () => {
  const idle = { running: true, replying: false, thinking: false };
  const pending = tool('bash', { command: 'npm run check' }, { ok: undefined, resultText: undefined });
  const user: TimelineItem = { kind: 'user', id: 'u', at, text: 'go' };

  it('says what the turn is doing: a running call, then the reply, then the reasoning', () => {
    expect(liveActivity([], { ...idle, running: false })).toBeNull();
    expect(liveActivity([pending], { ...idle, replying: true })).toBe('Working');
    expect(liveActivity([tool('read')], { ...idle, replying: true })).toBe('Writing the reply');
    expect(liveActivity([], { ...idle, thinking: true })).toBe('Thinking');
    expect(liveActivity([], idle)).toBe('Working');
  });

  it('ignores a call an earlier turn left open', () => {
    expect(liveActivity([pending, user], { ...idle, thinking: true })).toBe('Thinking');
  });
});
