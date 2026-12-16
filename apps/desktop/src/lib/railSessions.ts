import type { SessionSummary } from '@howlness/protocol';

/**
 * Whether this is the hidden session an agentic hook ran in. The engine keeps it (the hook's log line opens it, usage
 * counts it) but the Workspaces rail never lists it.
 */
export const isHookSession = (session: Pick<SessionSummary, 'hookRun' | 'hookOf'>): boolean => !!session.hookRun || !!session.hookOf;

/**
 * The sessions the rail may draw, count or search: the ones a person started or a lead launched. Not the hooks' own,
 * and not sub-agents (`parentId`, spawned with `task`): a sub-agent is a worker of one tool call, so it lives in its
 * spawner's thread as a card (whose Open button reaches its own page), never in the rail beside launched sessions.
 * The one filter each rail view reads.
 */
export function railSessions(sessions: readonly SessionSummary[]): SessionSummary[] {
  return sessions.filter((session) => !isHookSession(session) && !session.parentId);
}

/**
 * The header's "back" link of an open hook session: the session the hook ran for, while the app still has it. A hook
 * with no session of its own to return to (a scheduled one) has no link; the header still says it is a hook session.
 */
export function hookReturnTarget(session: SessionSummary, sessions: readonly SessionSummary[]): SessionSummary | null {
  if (!isHookSession(session) || !session.hookOf || session.hookOf === session.id) return null;
  return sessions.find((item) => item.id === session.hookOf) ?? null;
}

/** What the hook log line's "Open hook session" control does: open it, or say why it cannot. */
export function hookSessionLink(childSessionId: string | null | undefined, sessions: readonly SessionSummary[]): { session: SessionSummary } | { reason: string } {
  if (!childSessionId) return { reason: 'This run had no session to open (it ran without a model, or has not started one yet).' };
  const session = sessions.find((item) => item.id === childSessionId);
  return session ? { session } : { reason: 'The session of this run is gone (it was deleted, or the run is old).' };
}
