import type { AppState } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { FOCUS_REFRESH_MS, nextAppState, shouldReadOnFocus, STATE_RETRY_DELAYS_MS, stateRetryDelay } from './stateGuard';

const stateWith = (scopes: string[]): AppState => ({
  scopes: scopes.map((id) => ({ id, kind: 'folder', path: `C:\\${id}`, label: id })),
}) as unknown as AppState;

const populated = stateWith(['howlness']);
const other = stateWith(['other-repo']);
const empty = stateWith([]);

describe('nextAppState', () => {
  it('refuses an empty answer over a populated window, and keeps the workspaces it showed', () => {
    const decision = nextAppState(populated, empty);
    expect(decision.retry).toBe(true);
    expect(decision.state).toBe(populated);
  });

  it('believes the second empty answer in a row, because the user may have removed their last repo', () => {
    const first = nextAppState(populated, empty);
    const second = nextAppState(first.state, empty, { confirming: true });
    expect(second.retry).toBe(false);
    expect(second.state).toBe(empty);
  });

  it('believes an empty answer once the store is known to be empty', () => {
    const decision = nextAppState(empty, empty, { settled: true });
    expect(decision.retry).toBe(false);
    expect(decision.state).toBe(empty);
  });

  it('takes an answer with workspaces as it is', () => {
    const decision = nextAppState(populated, other);
    expect(decision.retry).toBe(false);
    expect(decision.state).toBe(other);
  });

  it('takes workspaces over an empty window, so a reload that read too early heals', () => {
    const decision = nextAppState(empty, populated);
    expect(decision.retry).toBe(false);
    expect(decision.state).toBe(populated);
  });

  it('shows the empty answer on a page that has no state yet, but does not believe it', () => {
    const decision = nextAppState(null, empty);
    expect(decision.retry).toBe(true);
    expect(decision.state).toBe(empty);
    expect(nextAppState(null, empty, { confirming: true }).retry).toBe(false);
  });
});

describe('stateRetryDelay', () => {
  it('waits a little, then longer, then gives up on the rail', () => {
    expect(STATE_RETRY_DELAYS_MS.map((_, attempt) => stateRetryDelay(attempt))).toEqual([500, 1500, 4000]);
    expect(stateRetryDelay(STATE_RETRY_DELAYS_MS.length)).toBeNull();
    expect(stateRetryDelay(STATE_RETRY_DELAYS_MS.length + 3)).toBeNull();
  });
});

describe('shouldReadOnFocus', () => {
  const fresh = { connected: true, scopes: 2, retrying: false, stateAt: 100_000, now: 110_000 };

  it('does not re-read a healthy state the socket keeps current while it is fresh', () => {
    expect(shouldReadOnFocus(fresh)).toBe(false);
  });

  it('reads again once the state is older than the focus window', () => {
    expect(shouldReadOnFocus({ ...fresh, now: 100_000 + FOCUS_REFRESH_MS - 1 })).toBe(false);
    expect(shouldReadOnFocus({ ...fresh, now: 100_000 + FOCUS_REFRESH_MS })).toBe(true);
  });

  it('reads again when the window cannot trust what it shows: no socket, no workspaces, or a refused read', () => {
    expect(shouldReadOnFocus({ ...fresh, connected: false })).toBe(true);
    expect(shouldReadOnFocus({ ...fresh, scopes: 0 })).toBe(true);
    expect(shouldReadOnFocus({ ...fresh, retrying: true })).toBe(true);
    expect(shouldReadOnFocus({ connected: true, scopes: 0, retrying: false, stateAt: 0, now: 1 })).toBe(true);
  });
});
