import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { defaultRailOrder, moveBlock, orderedSessions, pruneSessionOrder, railBlocks, readSessionOrder, writeSessionOrder } from './railOrder';

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z', cwd: '/x', costUsd: 0, tokens: 0,
  ...over,
} as SessionSummary);

const ids = (list: SessionSummary[]) => list.map((item) => item.id);
const row = (id: string, nested = false, worker = false) => ({ session: session(id), nested, worker });

/** The unit environment is plain Node: a small localStorage stands in for the browser's. */
beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
});

describe('orderedSessions', () => {
  it('keeps the stored order however much the sessions update', () => {
    const list = [session('c', { updatedAt: '2026-12-09T12:00:00.000Z' }), session('a'), session('b')];
    expect(ids(orderedSessions(list, ['a', 'b', 'c']))).toEqual(['a', 'b', 'c']);
    const later = [session('c', { updatedAt: '2026-12-10T12:00:00.000Z' }), session('a'), session('b', { state: 'running' })];
    expect(ids(orderedSessions(later, ['a', 'b', 'c']))).toEqual(['a', 'b', 'c']);
  });

  it('puts the sessions it does not know above the ranked ones, newest created first', () => {
    const list = [session('old', { createdAt: '2026-12-01T10:00:00.000Z' }), session('new', { createdAt: '2026-12-09T10:00:00.000Z' }), session('a')];
    expect(ids(orderedSessions(list, ['a']))).toEqual(['new', 'old', 'a']);
  });

  it('sorts by creation, and temporary runs last, before the user ever dragged a row', () => {
    const list = [
      session('run', { kind: 'temporary', createdAt: '2026-12-09T10:00:00.000Z' }),
      session('older', { createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-09T10:00:00.000Z' }),
      session('newer', { createdAt: '2026-12-08T10:00:00.000Z' }),
    ];
    expect(ids(orderedSessions(list, []))).toEqual(['newer', 'older', 'run']);
  });

  it('skips ids of sessions that are gone', () => {
    expect(ids(orderedSessions([session('a'), session('b')], ['gone', 'b', 'a']))).toEqual(['b', 'a']);
  });
});

describe('railBlocks', () => {
  it('makes a block of a row and the rows nested under it', () => {
    const blocks = railBlocks([row('a'), row('c', true), row('d', true), row('b')]);
    expect(blocks.map((block) => ({ rootId: block.rootId, lastId: block.lastId, rows: ids(block.rows.map((item) => item.session)) })))
      .toEqual([
        { rootId: 'a', lastId: 'd', rows: ['a', 'c', 'd'] },
        { rootId: 'b', lastId: 'b', rows: ['b'] },
      ]);
  });
});

describe('moveBlock', () => {
  it('drops a block above or below the one under the pointer', () => {
    expect(moveBlock(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b']);
    expect(moveBlock(['a', 'b', 'c'], 'a', 'b', 'after')).toEqual(['b', 'a', 'c']);
    expect(moveBlock(['a', 'b', 'c'], 'b', 'c', 'after')).toEqual(['a', 'c', 'b']);
  });

  it('leaves the list as it is when the move means nothing', () => {
    expect(moveBlock(['a', 'b'], 'a', 'a', 'before')).toEqual(['a', 'b']);
    expect(moveBlock(['a', 'b'], 'a', 'gone', 'before')).toEqual(['a', 'b']);
  });
});

describe('the stored order', () => {
  it('comes back as it was written', () => {
    writeSessionOrder({ one: ['a', 'b'], two: ['c'] });
    expect(readSessionOrder()).toEqual({ one: ['a', 'b'], two: ['c'] });
  });

  it('ignores a key that is not an order', () => {
    localStorage.setItem('howlness.rail.sessionOrder', '{not json');
    expect(readSessionOrder()).toEqual({});
    localStorage.setItem('howlness.rail.sessionOrder', JSON.stringify({ one: ['a', 7], two: 'nope' }));
    expect(readSessionOrder()).toEqual({ one: ['a'] });
  });

  it('drops repos and folders that are gone and sessions that were deleted', () => {
    expect(pruneSessionOrder({ one: ['a', 'gone'], two: ['c'] }, ['one'], ['a', 'c'])).toEqual({ one: ['a'] });
  });

  it('returns the same object when there is nothing to prune', () => {
    const order = { one: ['a'] };
    expect(pruneSessionOrder(order, ['one', 'two'], ['a'])).toBe(order);
  });
});

describe('defaultRailOrder', () => {
  it('orders by creation, temporary last, and never by the update time', () => {
    const older = session('older', { createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-09T10:00:00.000Z' });
    const newer = session('newer', { createdAt: '2026-12-02T10:00:00.000Z' });
    expect(defaultRailOrder(newer, older)).toBeLessThan(0);
    expect(defaultRailOrder(older, newer)).toBeGreaterThan(0);
    expect(defaultRailOrder(session('t', { kind: 'temporary' }), newer)).toBeGreaterThan(0);
  });
});
