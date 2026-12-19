import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { countUnread, isUnread, markSeen, markUnread, nextAttended, readSeen, sameSeen, SeenCache, writeSeen } from './sessionsSeen';

const session = (id: string, overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  scopeId: 'scope',
  title: id,
  kind: 'work',
  state: 'idle',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  lastTurnEndedAt: '2026-01-01T10:00:00.000Z',
  cwd: '/x',
  costUsd: 0,
  tokens: 0,
  ...overrides,
});

/** The unit environment is plain Node: a small localStorage stands in for the browser's. */
beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
});

describe('what the user has read of a repo\'s sessions', () => {
  it('marks a finished session unread until it is seen, and unread again when a newer turn ends', () => {
    const list = [session('a'), session('b')];
    expect(isUnread(list[0]!, {})).toBe(true);
    const seen = markSeen({}, list[0]!, list);
    expect(isUnread(list[0]!, seen)).toBe(false);
    expect(isUnread(list[1]!, seen)).toBe(true);
    expect(isUnread(session('a', { lastTurnEndedAt: '2026-01-01T11:00:00.000Z' }), seen)).toBe(true);
  });

  it('does not flag a session that is not finished', () => {
    expect(isUnread(session('a', { state: 'running' }), {})).toBe(false);
    expect(isUnread(session('a', { state: 'needs' }), {})).toBe(false);
    expect(isUnread(session('a', { state: 'error' }), {})).toBe(false);
    expect(isUnread(session('a', { state: 'interrupted' }), {})).toBe(false);
    // A draft has never finished a turn, whatever its updatedAt says.
    expect(isUnread(session('a', { lastTurnEndedAt: null }), {})).toBe(false);
  });

  it('stays read when the seen time is later than the finished turn', () => {
    expect(isUnread(session('a'), { a: '2026-01-01T12:00:00.000Z' })).toBe(false);
    expect(isUnread(session('a'), { a: '2026-01-01T09:00:00.000Z' })).toBe(true);
  });

  it('lets the user mark a session unread again, and read again', () => {
    const list = [session('a')];
    const unread = markUnread(markSeen({}, list[0]!, list), list[0]!, list);
    expect(unread).toEqual({});
    expect(isUnread(list[0]!, unread)).toBe(true);
    expect(isUnread(list[0]!, markSeen(unread, list[0]!, list))).toBe(false);
  });

  it('forgets sessions that were deleted', () => {
    expect(markUnread({ gone: 'x', a: '2026-01-01T10:00:00.000Z' }, session('a'), [session('a')])).toEqual({});
    expect(markSeen({ gone: 'x' }, session('a'), [session('a')])).toEqual({ a: '2026-01-01T10:00:00.000Z' });
  });

  it('is kept per repo and survives bad stored data', () => {
    writeSeen('r1', { a: '2026-01-01T10:00:00.000Z' });
    expect(readSeen('r1')).toEqual({ a: '2026-01-01T10:00:00.000Z' });
    expect(readSeen('r2')).toEqual({});
    localStorage.setItem('howlness.sessionsSeen.r3', '{not json');
    expect(readSeen('r3')).toEqual({});
    localStorage.setItem('howlness.sessionsSeen.r4', JSON.stringify({ a: 1, b: '2026-01-01T10:00:00.000Z', c: null }));
    expect(readSeen('r4')).toEqual({ b: '2026-01-01T10:00:00.000Z' });
  });

  it('knows when a written map already says the same', () => {
    expect(sameSeen({ a: 'x' }, { a: 'x' })).toBe(true);
    expect(sameSeen({ a: 'x' }, { a: 'y' })).toBe(false);
    expect(sameSeen({ a: 'x' }, { a: 'x', b: 'y' })).toBe(false);
  });
});

describe('whether the window is looked at', () => {
  it('takes focus and blur from the events themselves, and a click or key in the window counts as looking', () => {
    // A focus event is the window saying it is in front: hasFocus() can still be false at that moment (Electron).
    expect(nextAttended(false, 'focus')).toBe(true);
    expect(nextAttended(true, 'blur')).toBe(false);
    expect(nextAttended(false, 'use')).toBe(true);
    expect(nextAttended(true, 'use')).toBe(true);
  });

  it('leaves a hidden window away, and a shown one attended only when it has focus', () => {
    expect(nextAttended(true, 'hidden')).toBe(false);
    expect(nextAttended(false, 'shown', true)).toBe(true);
    expect(nextAttended(false, 'shown', false)).toBe(false);
    expect(nextAttended(true, 'shown', false)).toBe(false);
  });
});

describe('countUnread', () => {
  it('counts finished sessions the user has not read, and drops one as it is opened or back as it is marked unread', () => {
    const list = [session('a'), session('b'), session('c', { state: 'running' })];
    expect(countUnread(list, {})).toBe(2);
    const seen = markSeen({}, list[0]!, list);
    expect(countUnread(list, seen)).toBe(1);
    expect(countUnread(list, markUnread(seen, list[0]!, list))).toBe(2);
  });

  it('keeps a session the user marked unread unread across a reload', () => {
    const list = [session('a')];
    writeSeen('scope', markUnread(markSeen({}, list[0]!, list), list[0]!, list));
    expect(isUnread(list[0]!, readSeen('scope'))).toBe(true);
  });
});

describe('the seen cache', () => {
  it('parses each scope once and remembers what the user writes', () => {
    let reads = 0;
    const cache = new SeenCache((scopeId) => {
      reads += 1;
      return { [`s_${scopeId}`]: '2026-01-01T10:00:00.000Z' };
    });
    const first = cache.get('a');
    // Every rail row asks: same object back, no second parse.
    expect(cache.get('a')).toBe(first);
    expect(cache.get('a')).toBe(first);
    expect(reads).toBe(1);
    // Another scope is its own entry, and the first one stays cached.
    expect(cache.get('b')).toEqual({ s_b: '2026-01-01T10:00:00.000Z' });
    expect(cache.get('a')).toBe(first);
    expect(reads).toBe(2);
    // A write replaces the cached map without reading storage again.
    cache.set('a', { s_a: '2026-01-02T10:00:00.000Z' });
    expect(cache.get('a')).toEqual({ s_a: '2026-01-02T10:00:00.000Z' });
    expect(reads).toBe(2);
  });
});
