import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { findChangeMaster, findWorkspaceMaster, launchedSessions, leadBlockRows, subagentActivityBySpawner, subagentsOf } from './orchestration';
import { railSessions } from './railSessions';
import { buildSessionIndex } from './sessionIndex';
import { changeOf } from './openspec/changeOf';
import { sessionsByChange } from './openspec/sessionsByChange';
import { needsByChange } from './openspec/needs';
import { supersededStageSessions } from './openspec/stageSupersede';

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z', cwd: '/x', costUsd: 0, tokens: 0,
  ...over,
} as SessionSummary);

const at = (minute: number) => `2026-12-09T10:${String(minute).padStart(2, '0')}:00.000Z`;

/**
 * The app's one compiled session index: the rail, its groups and cards and the mounted messages read it instead of
 * filtering every session per row and per card. Every answer has to be the one the pure helpers give over the whole
 * list.
 */
describe('the session index', () => {
  const workspaceMaster = session('orch', { kind: 'workspace-master', scopeId: 'scope_a' });
  const master = session('master', { kind: 'workspace-master', scopeId: 'scope_a', openspec: { change: 'change-1', stage: null } });
  const dev = session('dev', { launchedBy: 'orch', messagedBy: null, createdAt: at(1), updatedAt: at(2), state: 'running' });
  const apply = session('apply', { scopeId: 'scope_a', openspec: { change: 'change-1', stage: 'Apply' }, parentId: 'dev', state: 'needs', createdAt: at(2), updatedAt: at(3) });
  const applyNew = session('apply2', { scopeId: 'scope_a', openspec: { change: 'change-1', stage: 'Apply' }, createdAt: at(4), updatedAt: at(5) });
  const review = session('review', { scopeId: 'scope_a', openspec: { change: 'change-1', stage: 'Code review' }, createdAt: at(5), updatedAt: at(6) });
  const hookRun = session('hookrun', { scopeId: 'scope_a', kind: 'temporary', hookOf: 'dev', hookRun: true });
  const plain = session('plain', { scopeId: 'scope_a', updatedAt: at(6) });
  const done = session('done', { scopeId: 'scope_b', launchedBy: 'master', lastTurnEndedAt: at(7) });
  const all = [workspaceMaster, master, dev, apply, applyNew, review, hookRun, plain, done];
  const index = buildSessionIndex(all);

  it('answers the same as the helpers over the whole list', () => {
    expect(index.all).toBe(all);
    expect(index.rail).toEqual(railSessions(all));
    expect(index.session('dev')).toBe(dev);
    expect(index.session('gone')).toBeNull();
    expect(index.workspaceMaster('scope_a')).toEqual(findWorkspaceMaster(all, 'scope_a'));
    expect(index.workspaceMaster('scope_b')).toBeNull();
    expect(index.changeMaster('scope_a', 'change-1')).toEqual(findChangeMaster(all, 'scope_a', 'change-1'));
    expect(index.launched(workspaceMaster)).toEqual(launchedSessions(workspaceMaster, all));
    expect(index.launched(master)).toEqual(launchedSessions(master, all));
    // Memoised: the same list comes back for the same lead, and the options are part of the answer.
    expect(index.launched(workspaceMaster)).toBe(index.launched(workspaceMaster));
    expect(index.launched(master, { sinceRequest: true })).toEqual(launchedSessions(master, all, { sinceRequest: true }));
    expect(index.blockRows(master)).toEqual(leadBlockRows(master, all));
    expect(index.children('dev')).toEqual(subagentsOf('dev', all));
    expect(index.children('nothing')).toEqual([]);
    expect(index.subagentActivity).toEqual(subagentActivityBySpawner(all));
    expect(index.superseded).toEqual(supersededStageSessions(all));
  });

  it('gives each session the change the helper gives it, and computes it once', () => {
    for (const item of all) expect(index.change(item)).toBe(item.id === 'done' ? 'change-1' : changeOf(item, all));
    expect(index.change(null)).toBeNull();
    expect(index.change(apply)).toBe('change-1');
  });

  it('attaches a Change Master task in a sibling repo to the master\'s scope and change, its sub-agents too', () => {
    const crossMaster = session('cm', { scopeId: 'scope_a', kind: 'workspace-master', openspec: { change: 'change-2', stage: null } });
    const crossTask = session('task', { scopeId: 'scope_b', launchedBy: 'cm', openspec: { change: 'change-2', stage: null }, state: 'needs' });
    const legacy = session('legacy', { scopeId: 'scope_b', launchedBy: 'cm' });
    const sub = session('sub', { scopeId: 'scope_b', parentId: 'legacy', state: 'needs' });
    const idx = buildSessionIndex([crossMaster, crossTask, legacy, sub]);
    expect(idx.changeHome(crossTask)).toBe('scope_a');
    expect(idx.changeHome(legacy)).toBe('scope_a');
    expect(idx.changeHome(sub)).toBe('scope_a');
    expect(idx.changeHome(crossMaster)).toBeNull();
    expect(idx.change(crossTask)).toBe('change-2');
    expect(idx.change(legacy)).toBe('change-2');
    expect(idx.change(sub)).toBe('change-2');
    expect([...needsByChange([crossMaster, crossTask, legacy, sub], 'scope_a', idx)]).toEqual([['change-2', 2]]);
    expect([...needsByChange([crossMaster, crossTask, legacy, sub], 'scope_b', idx)]).toEqual([]);
  });

  it('splits a scope into changes exactly as the unindexed pass does', () => {
    const every = index.rail;
    const ofScope = every.filter((item) => item.scopeId === 'scope_a' && item.kind !== 'review');
    const scoped = index.railByScope.get('scope_a') ?? [];
    expect(scoped).toEqual(every.filter((item) => item.scopeId === 'scope_a'));
    const indexed = sessionsByChange(ofScope, every, ofScope, index);
    const plainSplit = sessionsByChange(ofScope, every, ofScope);
    expect([...indexed.byChange].map(([key, list]) => [key, list.map((item) => item.id)]))
      .toEqual([...plainSplit.byChange].map(([key, list]) => [key, list.map((item) => item.id)]));
    expect(indexed.other.map((item) => item.id)).toEqual(plainSplit.other.map((item) => item.id));
    expect([...needsByChange(all, 'scope_a', index)]).toEqual([...needsByChange(all, 'scope_a')]);
  });
});
