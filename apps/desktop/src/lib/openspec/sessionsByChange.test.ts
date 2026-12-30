import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { buildSessionIndex } from '../sessionIndex';
import { changeMasterChanges, changeShowsLead, sessionsByChange } from './sessionsByChange';

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z', cwd: '/x', costUsd: 0, tokens: 0, plan: { goal: null, todos: [] },
  ...over,
} as SessionSummary);

const hookRun = (id: string, hookOf: string) => session(id, { kind: 'temporary', title: 'Hook · review', hookOf });

function split(all: SessionSummary[]) {
  const { byChange, other } = sessionsByChange(all, all, all);
  return { byChange: Object.fromEntries([...byChange].map(([change, list]) => [change, list.map((item) => item.id)])), other: other.map((item) => item.id) };
}

describe('sessionsByChange, hook runs', () => {
  const master = session('master', { kind: 'workspace-master', openspec: { change: 'proj-1', stage: null } });

  it('draws the hook run of a Change Master in that change, not in Other', () => {
    expect(split([master, hookRun('run', 'master')])).toEqual({ byChange: { 'proj-1': ['run'] }, other: [] });
  });

  it('draws the hook run of a session a master launched in the master\'s change', () => {
    const dev = session('dev', { launchedBy: 'master' });
    expect(split([master, dev, hookRun('run', 'dev')])).toEqual({ byChange: { 'proj-1': ['dev', 'run'] }, other: [] });
  });

  it('draws the hook run of a tagged session in that session\'s change', () => {
    const stage = session('stage', { openspec: { change: 'proj-2', stage: 'apply' } });
    expect(split([stage, hookRun('run', 'stage')]).byChange).toEqual({ 'proj-2': ['stage', 'run'] });
  });

  it('keeps the hook run of an untagged session in Other', () => {
    expect(split([master, session('plain'), hookRun('run', 'plain')])).toEqual({ byChange: {}, other: ['plain', 'run'] });
  });

  it('lists an untagged session a Change Master launched in that change, not nowhere', () => {
    const dev = session('dev', { launchedBy: 'master' });
    expect(split([master, dev])).toEqual({ byChange: { 'proj-1': ['dev'] }, other: [] });
  });

  it('lists a session the Change Master tagged stage: null in its change', () => {
    const task = session('task', { launchedBy: 'master', openspec: { change: 'proj-1', stage: null } });
    expect(split([master, task])).toEqual({ byChange: { 'proj-1': ['task'] }, other: [] });
  });

  it('draws a Change Master task in a sibling repo under the change, not as a loose row of that repo', () => {
    const specs = session('cm', { scopeId: 'specs', kind: 'workspace-master', openspec: { change: 'proj-1', stage: null } });
    const task = session('task', { scopeId: 'ui', launchedBy: 'cm', openspec: { change: 'proj-1', stage: null } });
    const legacy = session('legacy', { scopeId: 'ui', launchedBy: 'cm' });
    const all = [specs, task, legacy];
    const index = buildSessionIndex(all);
    const shown = (scopeId: string) => all.filter((item) => (index.changeHome(item) ?? item.scopeId) === scopeId);
    expect(shown('ui')).toEqual([]);
    const { byChange, other } = sessionsByChange(shown('specs'), all, shown('specs'), index);
    expect(byChange.get('proj-1')?.map((item) => item.id)).toEqual(['task', 'legacy']);
    expect(other).toEqual([]);
  });

  it('is what the rail uses to file a sibling-repo task under the master and open it in its own repo', () => {
    const rail = readFileSync(new URL('../components/ScopeRail.svelte', import.meta.url), 'utf8');
    expect(rail).toContain('const home = store.sessionIndex.changeHome(session) ?? session.scopeId;');
    expect(rail).toContain('scopeId = session.scopeId || scopeId;');
    expect(rail).toContain('await store.openSession(scopeId, session.id);');
    expect(rail).toContain('scopeId = store.sessionIndex.changeHome(session) ?? scopeId;');
    expect(rail).toContain('railRepos.names(scopeId, change)');
  });
});

describe('changeMasterChanges (the rail keeps a Change Master card even when the change is archived or gone)', () => {
  const master = (change: string, over: Partial<SessionSummary> = {}) => session(`cm-${change}`, {
    kind: 'workspace-master', openspec: { change, stage: null }, ...over,
  });

  it('names every change with a Change Master, once, leaving out stage runs and archived records', () => {
    expect(changeMasterChanges([
      master('harden-auth'),
      master('gone-change'),
      session('staged', { kind: 'workspace-master', openspec: { change: 'x', stage: 'Apply' } }),
      session('plain'),
      master('harden-auth', { id: 'duplicate' }),
      master('old', { archivedAt: '2026-12-21T00:00:00.000Z' }),
    ])).toEqual(['harden-auth', 'gone-change']);
  });

  it('is what the rail groups from, so an archived change with only its Change Master keeps its group', () => {
    const rail = readFileSync(new URL('./rail.svelte.ts', import.meta.url), 'utf8');
    expect(rail).toContain('changeMasterChanges(ofScope)');
    expect(rail).toMatch(/for \(const name of new Set\(\[\.\.\.byChange\.keys\(\), \.\.\.changeMasterChanges\(ofScope\)\]\)\)/);
  });
});

describe('changeShowsLead (the archived change group shows a Change Master card even before one exists)', () => {
  it('shows a lead of every active change, every archived change, and a gone change whose Change Master remains', () => {
    expect(changeShowsLead({ active: true, archived: false, master: false })).toBe(true);
    expect(changeShowsLead({ active: false, archived: true, master: false })).toBe(true);
    expect(changeShowsLead({ active: false, archived: false, master: true })).toBe(true);
    expect(changeShowsLead({ active: false, archived: false, master: false })).toBe(false);
  });

  it('is what the rail renders the lead from, and its click opens the Change Master', () => {
    const rail = readFileSync(new URL('./rail.svelte.ts', import.meta.url), 'utf8');
    expect(rail).toContain('archivedByName = new Map(railChanges.archived(scope.id)');
    expect(rail).toContain('changeShowsLead({ active: !!summary, archived: !!archivedChange, master: !!master })');
    expect(rail).toContain('lead: leadShown ? LeadCard : undefined');
    expect(rail).toContain('...(archivedChange ? { leadReadOnly: true } : {})');
    const card = readFileSync(new URL('../components/LeadCard.svelte', import.meta.url), 'utf8');
    expect(card).toContain('import { liveState, openChangeMaster } from \'../openspec/openspec.svelte\'');
    expect(card).toContain('else if (group) await openChangeMaster(scope.id, group.key);');
    expect(card).toContain('the change is archived, so its stages cannot run');
  });
});
