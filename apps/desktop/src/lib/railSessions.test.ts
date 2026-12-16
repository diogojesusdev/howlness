import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { hookReturnTarget, hookSessionLink, isHookSession, railSessions } from './railSessions';
import { sessionsByChange } from './openspec/sessionsByChange';
import { countUnread } from './sessionsSeen';

const session = (id: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 's1', title: id, kind: 'work', state: 'idle', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', costUsd: 0, ...extra,
} as SessionSummary);

describe('railSessions', () => {
  const plain = session('plain');
  const hooked = session('hooked', { kind: 'temporary', hookRun: true, hookOf: 'plain' });
  const scheduled = session('scheduled', { kind: 'temporary', hookRun: true });
  const legacy = session('legacy', { kind: 'temporary', hookOf: 'plain' });
  const subagent = session('worker', { parentId: 'hooked' });

  it('drops every hook session, scheduled or tied to a session, and keeps the rest', () => {
    expect(railSessions([plain, hooked, scheduled, legacy, session('other')]).map((item) => item.id)).toEqual(['plain', 'other']);
    expect(isHookSession(plain)).toBe(false);
  });

  it('drops every sub-agent: it lives in its spawner\'s thread, not in the rail beside launched sessions', () => {
    expect(railSessions([plain, hooked, subagent]).map((item) => item.id)).toEqual(['plain']);
    const list = [plain, session('worker-of-plain', { parentId: 'plain' }), session('launched', { launchedBy: 'plain' })];
    expect(railSessions(list).map((item) => item.id)).toEqual(['plain', 'launched']);
  });

  it('leaves no hook session in any group, nor in the counts', () => {
    const all = [plain, hooked, scheduled];
    const shown = railSessions(all);
    const { byChange, other } = sessionsByChange(shown, shown, shown);
    expect([...byChange.values()].flat()).toEqual([]);
    expect(other.map((item) => item.id)).toEqual(['plain']);
    expect(countUnread(shown, {})).toBeLessThanOrEqual(1);
  });
});

describe('hookReturnTarget', () => {
  const parent = session('parent');
  it('points a hook session back at the session it ran for', () => {
    expect(hookReturnTarget(session('h', { hookRun: true, hookOf: 'parent' }), [parent])?.id).toBe('parent');
  });
  it('has no target for a scheduled hook, a gone parent or a session that is no hook', () => {
    expect(hookReturnTarget(session('h', { hookRun: true }), [parent])).toBeNull();
    expect(hookReturnTarget(session('h', { hookRun: true, hookOf: 'gone' }), [parent])).toBeNull();
    expect(hookReturnTarget(session('x', { hookOf: undefined }), [parent])).toBeNull();
  });
});

describe('hookSessionLink', () => {
  const child = session('child', { hookRun: true });
  it('opens an existing hook session', () => {
    expect(hookSessionLink('child', [child])).toEqual({ session: child });
  });
  it('says why when the run has no session or it is gone', () => {
    expect(hookSessionLink(null, [child])).toHaveProperty('reason');
    expect(hookSessionLink(undefined, [child])).toHaveProperty('reason');
    expect(hookSessionLink('missing', [child])).toMatchObject({ reason: expect.stringContaining('gone') });
  });
});
