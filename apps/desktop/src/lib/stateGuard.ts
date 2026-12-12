import type { AppState } from '@howlness/protocol';

/**
 * How long the window waits before reading `/api/state` again, once per attempt: the first wait covers a read
 * that raced the engine (a reload during a landing, a tray restart), the later ones a restart that takes a few
 * seconds. After the last wait the rail keeps what it shows and offers Retry instead of guessing.
 */
export const STATE_RETRY_DELAYS_MS = [500, 1500, 4000] as const;

/** What the window does with one `/api/state` answer. */
export interface AppStateDecision {
  /** What the window shows from now on: the answer, or the state it already had. */
  state: AppState;
  /** The answer is not believed yet: keep `state` and ask the engine again. */
  retry: boolean;
}

export interface AppStateGuardOptions {
  /** An empty answer was confirmed since the last state with workspaces, so another one is no longer a surprise. */
  settled?: boolean;
  /** This read is the second look after a refused answer, or one the user asked for while unsure: believe it. */
  confirming?: boolean;
}

/**
 * Decide what an `/api/state` answer does to the window.
 *
 * An answer without a single workspace is what reading the engine too early looks like — a reload while a landing
 * restarts it — and taking it as truth blanked the rail ("Nothing added yet") while `scopes.json` still held the
 * repos and the sessions kept working. So the first such answer is refused, the window keeps the workspaces it
 * shows, and the store asks again; a second empty answer settles it, because removing the last repo really does
 * empty the list. On a page that had no state yet there is nothing to keep, so the empty answer is shown but not
 * believed: the rail says it is reconnecting rather than "Nothing added yet".
 */
export function nextAppState(current: AppState | null, incoming: AppState, { settled = false, confirming = false }: AppStateGuardOptions = {}): AppStateDecision {
  if (incoming.scopes.length > 0) return { state: incoming, retry: false };
  const kept = current?.scopes.length ?? 0;
  // Nothing to protect while the window already shows an empty store it settled on, or when this is the look that
  // settles it. An empty answer never displaces workspaces the window is showing.
  if (confirming || (settled && kept === 0)) return { state: incoming, retry: false };
  return { state: kept > 0 && current ? current : incoming, retry: true };
}

/** The wait before attempt number `attempt` (0 is the first retry of a round); null once the ladder is spent. */
export function stateRetryDelay(attempt: number): number | null {
  return STATE_RETRY_DELAYS_MS[attempt] ?? null;
}
