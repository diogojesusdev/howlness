import { describe, expect, it } from 'vitest';
import type { AppState, Scope, SessionSummary } from '@howlness/protocol';
import { orderScopesEdit, PendingEdits, removeScopeEdit, removeSessionEdit, renameScopeEdit, scopeMembersEdit, sessionEdit } from './optimistic';

type State = Pick<AppState, 'sessions' | 'scopes'>;
const session = (id: string, title = id): SessionSummary => ({
  id, scopeId: 's', title, kind: 'work', state: 'idle', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', cwd: '.', costUsd: 0, tokens: 0,
});
const scope = (id: string, extra: Partial<Scope> = {}): Scope => ({ id, kind: 'folder', label: id, path: `/${id}`, addedAt: '2026-01-01T00:00:00Z', ...extra });
const fresh = (): State => ({ sessions: [session('a'), session('b'), session('c')], scopes: [scope('x'), scope('y'), scope('z')] });

/** An engine whose answers the test gives, one request at a time. */
function rig() {
  let state = fresh();
  const edits = new PendingEdits<State>(() => state);
  const calls: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  const send = () => new Promise<void>((resolve, reject) => { calls.push({ resolve, reject }); });
  return { edits, calls, send, get state() { return state; }, receive(next: State, since?: number) { edits.reapply(next, since); state = next; } };
}
const ids = (items: Array<{ id: string }>) => items.map((item) => item.id).join('');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('PendingEdits', () => {
  it('shows a change before the engine answers, and undoes it with the error when it refuses', async () => {
    const r = rig();
    const sent = r.edits.run('scopes', orderScopesEdit(r.state, ['z', 'x', 'y']), r.send);
    expect(ids(r.state.scopes)).toBe('zxy');
    r.calls[0]!.reject(new Error('disk full'));
    await expect(sent).rejects.toThrow('disk full');
    expect(ids(r.state.scopes)).toBe('xyz');
  });

  it('keeps the change over an older state the engine sends meanwhile, until its own state has arrived', async () => {
    const r = rig();
    let arrived = () => {};
    const sent = r.edits.run('session:a', sessionEdit(r.state, 'a', { title: 'New' }), r.send, () => new Promise<void>((resolve) => { arrived = resolve; }));
    const before = r.edits.now();
    r.receive(fresh(), before);
    expect(r.state.sessions[0]!.title).toBe('New');
    r.calls[0]!.resolve();
    await sent;
    // A read that started before the engine said yes, answered after it.
    r.receive(fresh(), before);
    expect(r.state.sessions[0]!.title).toBe('New');
    // One that started after it is the truth, whatever it says.
    const shortened = { ...fresh(), sessions: [session('a', 'Ne…')] };
    r.receive(shortened, r.edits.now());
    expect(r.state.sessions[0]!.title).toBe('Ne…');
    arrived();
    await tick();
    r.receive(fresh());
    expect(r.state.sessions[0]!.title).toBe('a');
  });

  it('sends edits of one line in order, and a refused one leaves the later one in place', async () => {
    const r = rig();
    const first = r.edits.run('scopes', orderScopesEdit(r.state, ['y', 'x', 'z']), r.send);
    const second = r.edits.run('scopes', orderScopesEdit(r.state, ['z', 'y', 'x']), r.send);
    expect(ids(r.state.scopes)).toBe('zyx');
    expect(r.calls).toHaveLength(1);
    r.calls[0]!.reject(new Error('no'));
    await expect(first).rejects.toThrow('no');
    expect(ids(r.state.scopes)).toBe('zyx');
    await tick();
    r.calls[1]!.resolve();
    await second;
    expect(ids(r.state.scopes)).toBe('zyx');
  });
});

describe('the edits', () => {
  const roundTrip = (make: (state: State) => { apply(state: State): void; undo(state: State): void }, start = fresh()) => {
    const before = JSON.stringify(start);
    const edit = make(start);
    edit.apply(start);
    edit.apply(start);
    const shown = JSON.parse(JSON.stringify(start)) as State;
    edit.undo(start);
    expect(JSON.stringify(start)).toBe(before);
    return shown;
  };

  it('apply twice like once, and undo to exactly what was there', () => {
    expect(ids(roundTrip((state) => removeSessionEdit(state, 'b')).sessions)).toBe('ac');
    expect(ids(roundTrip((state) => removeScopeEdit(state, 'x')).scopes)).toBe('yz');
    expect(ids(roundTrip((state) => orderScopesEdit(state, ['z'])).scopes)).toBe('zxy');
    expect(roundTrip((state) => renameScopeEdit(state, 'y', 'Why')).scopes[1]!.label).toBe('Why');
  });

  it('moves repos in and out of a multi-repo workspace', () => {
    const grouped = (): State => ({ sessions: [], scopes: [scope('g', { members: ['x', 'y'] }), scope('x', { group: 'g' }), scope('y', { group: 'g' }), scope('z')] });
    const shown = roundTrip((state) => scopeMembersEdit(state, 'g', ['z', 'x']), grouped());
    expect(shown.scopes[0]!.members).toEqual(['z', 'x']);
    expect(shown.scopes.map((item) => item.group ?? '-')).toEqual(['-', 'g', '-', 'g']);
  });

  it('do nothing to a session or workspace that is gone', () => {
    const state = fresh();
    sessionEdit(state, 'gone', { title: 'x' }).apply(state);
    removeScopeEdit(state, 'gone').undo(state);
    expect(state).toEqual(fresh());
  });
});
