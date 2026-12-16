import { createSubscriber } from 'svelte/reactivity';
import type { SessionSummary } from '@howlness/protocol';
import { cardAge } from './sessionCard';

/** Ticks while something reads it, so "5m ago" stays true without anything else changing. */
const subscribe = createSubscriber((update) => {
  const timer = setInterval(update, 30_000);
  return () => clearInterval(timer);
});

/**
 * When the session last did something: while it runs, its last update; once it stopped, the end of its last turn.
 * (`updatedAt` alone also moves on a rename or an archive.)
 */
export const lastActivityAt = (session: Pick<SessionSummary, 'state' | 'updatedAt' | 'lastTurnEndedAt'>): string =>
  session.state === 'running' ? session.updatedAt : session.lastTurnEndedAt ?? session.updatedAt;

/** `5m ago` for the session's last activity; reactive, re-evaluated every 30 seconds while it is on screen. */
export function sessionAge(session: Pick<SessionSummary, 'state' | 'updatedAt' | 'lastTurnEndedAt'>): string {
  subscribe();
  return cardAge(lastActivityAt(session));
}
