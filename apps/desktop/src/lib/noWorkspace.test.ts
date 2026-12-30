import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { noWorkspaceSessions, scopeViewAllowed, scopeViewFor, showsNewNoWorkspaceEntry, showsNoWorkspaceSection } from './noWorkspace';
import type { Tab } from './store.svelte';

const ALL_VIEWS: Tab[] = ['sessions', 'source', 'artifacts', 'terminal', 'repoArtifacts', 'notes', 'memory', 'cost', 'capabilities', 'settings', 'retro', 'validate'];

describe('scope views of No workspace', () => {
  it('offers only sessions, notes, memory and cost', () => {
    expect(ALL_VIEWS.filter((view) => scopeViewAllowed(view, true))).toEqual(['sessions', 'notes', 'memory', 'cost']);
  });

  it('leaves every view of a real workspace alone', () => {
    expect(ALL_VIEWS.every((view) => scopeViewAllowed(view, false))).toBe(true);
    expect(scopeViewFor('source', false)).toBe('source');
  });

  it('falls back to sessions for a view it does not have (saved view, link, shortcut)', () => {
    for (const view of ['source', 'artifacts', 'terminal', 'repoArtifacts', 'settings', 'capabilities'] as Tab[]) {
      expect(scopeViewFor(view, true)).toBe('sessions');
    }
    expect(scopeViewFor('memory', true)).toBe('memory');
  });
});

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'own', title: id, kind: 'work', state: 'idle', createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z', cwd: '/x', costUsd: 0, tokens: 0,
  ...over,
} as SessionSummary);

const ids = (list: SessionSummary[]) => list.map((item) => item.id);

describe('noWorkspaceSessions', () => {
  it('keeps only the app folder\'s own sessions, split into open, reviews and archived', () => {
    const list = [
      session('a'),
      session('elsewhere', { scopeId: 'work' }),
      session('review', { kind: 'review' }),
      session('old', { archivedAt: '2026-12-09T11:00:00.000Z' }),
    ];
    const split = noWorkspaceSessions(list, 'own');
    expect(ids(split.live)).toEqual(['a']);
    expect(ids(split.reviews)).toEqual(['review']);
    expect(ids(split.archived)).toEqual(['old']);
  });

  it('has nothing at all when the app folder was never used', () => {
    expect(noWorkspaceSessions([session('a')], null)).toEqual({ live: [], reviews: [], archived: [] });
    expect(noWorkspaceSessions([], 'own')).toEqual({ live: [], reviews: [], archived: [] });
  });

  it('never lists a Workspace Master an older install left there, open or archived', () => {
    const split = noWorkspaceSessions([session('orch', { kind: 'workspace-master' }), session('old', { kind: 'workspace-master', archivedAt: '2026-12-09T11:00:00.000Z' }), session('a')], 'own');
    expect(ids(split.live)).toEqual(['a']);
    expect(ids(split.archived)).toEqual([]);
  });

  it('follows the rail order the user dragged the rows into', () => {
    const list = [session('a', { createdAt: '2026-12-09T10:00:00.000Z' }), session('b', { createdAt: '2026-12-08T10:00:00.000Z' }), session('c', { createdAt: '2026-12-07T10:00:00.000Z' })];
    expect(ids(noWorkspaceSessions(list, 'own', ['c', 'b', 'a']).live)).toEqual(['c', 'b', 'a']);
  });

  it('shows the No workspace section once it holds a session or is the selected folder, and never without the folder', () => {
    expect(showsNoWorkspaceSection(true, 0, false)).toBe(false);
    expect(showsNoWorkspaceSection(true, 1, false)).toBe(true);
    expect(showsNoWorkspaceSection(true, 0, true)).toBe(true);
    expect(showsNoWorkspaceSection(false, 3, true)).toBe(false);
  });

  it('offers the bottom New session row only while the section is hidden, nothing is searched and the state is there', () => {
    expect(showsNewNoWorkspaceEntry(false, false)).toBe(true);
    expect(showsNewNoWorkspaceEntry(true, false)).toBe(false);
    expect(showsNewNoWorkspaceEntry(false, true)).toBe(false);
    expect(showsNewNoWorkspaceEntry(false, false, true)).toBe(false);
  });

  it('narrows every list by the search words, newest updated first among reviews', () => {
    const list = [
      session('fix login'),
      session('other'),
      session('fix review', { kind: 'review', updatedAt: '2026-12-01T10:00:00.000Z' }),
      session('fix older review', { kind: 'review', updatedAt: '2026-12-09T10:00:00.000Z' }),
      session('fix archived', { archivedAt: '2026-12-09T10:00:00.000Z' }),
    ];
    expect(ids(noWorkspaceSessions(list, 'own', undefined, 'fix').live)).toEqual(['fix login']);
    expect(ids(noWorkspaceSessions(list, 'own', undefined, 'fix').reviews)).toEqual(['fix older review', 'fix review']);
    expect(ids(noWorkspaceSessions(list, 'own', undefined, 'fix archived').archived)).toEqual(['fix archived']);
  });
});
