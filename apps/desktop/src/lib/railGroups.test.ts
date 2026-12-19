import { afterEach, describe, expect, it } from 'vitest';
import type { Scope, SessionSummary } from '@howlness/protocol';
import { addRailGrouper, workspaceMastersFirst, railGroups } from './railGroups';

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z', cwd: '/x', costUsd: 0, tokens: 0, plan: { goal: null, todos: [] },
  ...over,
} as SessionSummary);

const scope = { id: 'scope', label: 'repo', kind: 'repo', path: '/x' } as Scope;
const ids = (list: SessionSummary[]) => list.map((item) => item.id);

describe('workspaceMastersFirst', () => {
  it('moves Workspace Masters to the top and keeps the order otherwise', () => {
    const list = [session('a'), session('o1', { kind: 'workspace-master' }), session('b'), session('o2', { presetId: 'workspace-master' }), session('c')];
    expect(ids(workspaceMastersFirst(list))).toEqual(['o1', 'o2', 'a', 'b', 'c']);
  });

  it('leaves a list without Workspace Masters as it is', () => {
    expect(ids(workspaceMastersFirst([session('b'), session('a')]))).toEqual(['b', 'a']);
  });
});

describe('railGroups', () => {
  let remove: (() => void) | null = null;
  afterEach(() => { remove?.(); remove = null; });

  it('puts the Workspace Masters first within each group, whatever order the grouper chose', () => {
    remove = addRailGrouper((_scope, sessions) => [
      { key: 'g', label: 'g', sessions: [...sessions].reverse() },
    ]);
    const groups = railGroups(scope, [session('o', { kind: 'workspace-master' }), session('a'), session('b')]);
    expect(groups?.map((group) => ids(group.sessions))).toEqual([['o', 'b', 'a']]);
  });

  it('is null when no grouper claims the scope', () => {
    expect(railGroups(scope, [session('a')])).toBeNull();
  });
});
