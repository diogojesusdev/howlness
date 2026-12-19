import { readFileSync } from 'node:fs';
import type { SessionSummary } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { isVisibleSession, RETURN_HISTORY, sessionReturn, visitSession, type SessionPlace } from './sessionReturn';

const session = (id: string, updatedAt: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  scopeId: 's-1',
  title: id,
  kind: 'work',
  state: 'idle',
  cwd: 'C:\\work',
  branch: null,
  worktree: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt,
  ...extra,
}) as unknown as SessionSummary;

const at = (hour: number) => `2026-01-01T${String(hour).padStart(2, '0')}:00:00.000Z`;
const place = (id: string, scopeId = 's-1'): SessionPlace => ({ id, scopeId });

describe('visitSession', () => {
  it('keeps the newest visit first, one entry per session, capped', () => {
    let history: SessionPlace[] = [];
    for (let n = 1; n <= RETURN_HISTORY + 5; n += 1) history = visitSession(history, place(`s${n}`));
    expect(history).toHaveLength(RETURN_HISTORY);
    expect(history[0].id).toBe(`s${RETURN_HISTORY + 5}`);
    expect(history.at(-1)?.id).toBe('s6');
    // Going back to a session already in the history moves it to the front instead of repeating it.
    const back = visitSession(history, place('s10'));
    expect(back[0].id).toBe('s10');
    expect(back.filter((entry) => entry.id === 's10')).toHaveLength(1);
    expect(back).toHaveLength(RETURN_HISTORY);
  });
});

describe('sessionReturn', () => {
  const a = session('a', at(9));
  const b = session('b', at(10));
  const c = session('c', at(12));
  const all = [c, b, a];

  it('returns to the previous session the user was in, not the most recent one', () => {
    const next = sessionReturn({ history: [place('b'), place('a')], removed: ['b'], sessions: all, scopeId: 's-1' });
    expect(next).toEqual(place('a'));
  });

  it('skips deleted, archived and missing sessions on the way back', () => {
    const archived = session('archived', at(11), { archivedAt: at(11) });
    const history = [place('gone'), place('archived'), place('deleted'), place('a')];
    const next = sessionReturn({
      history,
      removed: ['active', 'deleted'],
      sessions: [archived, ...all],
      scopeId: 's-1',
    });
    expect(next).toEqual(place('a'));
  });

  it('skips review, temporary, child and hook-run sessions on the way back', () => {
    const history = [
      place('review'),
      place('temporary'),
      place('child'),
      place('hook'),
      place('tmp-flag'),
      place('a'),
    ];
    const sessions = [
      session('review', at(20), { kind: 'review' }),
      session('temporary', at(20), { kind: 'temporary' }),
      session('child', at(20), { parentId: 'a' }),
      session('hook', at(20), { hookRun: true }),
      session('tmp-flag', at(20), { temporary: true }),
      a,
    ];
    expect(sessionReturn({ history, removed: ['active'], sessions, scopeId: 's-1' })).toEqual(place('a'));
  });

  it('falls back to the remaining session with the most recent activity in the workspace', () => {
    const next = sessionReturn({ history: [place('deleted')], removed: ['deleted', 'other'], sessions: [a, c, b], scopeId: 's-1' });
    expect(next).toEqual(place('c'));
  });

  it('counts the Workspace Master as any other visible session by its activity, and leaves out hidden ones', () => {
    const workspaceMaster = session('lead', at(13), { kind: 'workspace-master' });
    const review = session('review', at(14), { kind: 'review' });
    const child = session('child', at(14), { parentId: 'a' });
    const hook = session('hook', at(14), { hookRun: true });
    const archived = session('archived', at(14), { archivedAt: at(14) });
    const otherScope = session('elsewhere', at(15), { scopeId: 's-2' });
    const next = sessionReturn({
      history: [],
      removed: ['active'],
      sessions: [workspaceMaster, review, child, hook, archived, otherScope, a, b],
      scopeId: 's-1',
    });
    expect(next).toEqual(place('lead'));
  });

  it('opens nothing when no visible session is left in the workspace', () => {
    const next = sessionReturn({ history: [place('a'), place('b')], removed: ['a', 'b'], sessions: [a, b, session('other', at(9), { scopeId: 's-2' })], scopeId: 's-1' });
    expect(next).toBeNull();
    expect(sessionReturn({ history: [], removed: ['a'], sessions: [a], scopeId: 's-1' })).toBeNull();
    expect(sessionReturn({ history: [], removed: [], sessions: [], scopeId: null })).toBeNull();
  });

  it('leaves the previous session alone when a session the user is not in is deleted', () => {
    const next = sessionReturn({ history: [place('b'), place('a')], removed: ['c'], sessions: all, scopeId: 's-1' });
    expect(next).toEqual(place('b'));
  });

  it('skips every session of a bulk delete, the open one included', () => {
    const history = [place('b'), place('c'), place('a')];
    const next = sessionReturn({ history, removed: ['b', 'c', 'd'], sessions: [session('d', at(15)), ...all], scopeId: 's-1' });
    expect(next).toEqual(place('a'));
  });

  it('is only shown the sessions a user can be in', () => {
    expect(isVisibleSession(a)).toBe(true);
    expect(isVisibleSession(session('lead', at(1), { kind: 'workspace-master' }))).toBe(true);
    expect(isVisibleSession(session('x', at(1), { archivedAt: at(2) }))).toBe(false);
    expect(isVisibleSession(session('x', at(1), { kind: 'review' }))).toBe(false);
    expect(isVisibleSession(session('x', at(1), { kind: 'temporary' }))).toBe(false);
    expect(isVisibleSession(session('x', at(1), { parentId: 'a' }))).toBe(false);
    expect(isVisibleSession(session('x', at(1), { hookRun: true }))).toBe(false);
  });
});

describe('store wiring', () => {
  const store = readFileSync(new URL('./store.svelte.ts', import.meta.url), 'utf8');

  it('records the sessions the user is in and forgets the remembered one when nothing is open', () => {
    expect(store).toContain('visitSession(this.#sessionHistory, { id, scopeId: session.scopeId })');
    expect(store).toMatch(/if \(!id\) \{[\s\S]*?localStorage\.removeItem\(`howlness\.session\.\$\{this\.scopeId\}`\)/);
  });

  it('returns to a previous session only when the open one was deleted or archived', () => {
    // Deleting: the replacement is picked while the state still lists the sessions, before refreshState.
    expect(store).toMatch(/if \(this\.sessionId && unique\.includes\(this\.sessionId\)\) await this\.#returnAfter\(unique\);[\s\S]*?await this\.refreshState\(\)/);
    // Archiving one, or several at once, under the same guard.
    expect(store).toMatch(/if \(archived && this\.sessionId === id\) await this\.#returnAfter\(\[id\]\)/);
    expect(store).toMatch(/await this\.refreshState\(\);\n    if \(this\.sessionId && unique\.includes\(this\.sessionId\)\) \{\n      await this\.#returnAfter\(unique\);/);
    expect(store).not.toContain('this.workSessions[0] ?? this.Workspace Master');
  });
});
