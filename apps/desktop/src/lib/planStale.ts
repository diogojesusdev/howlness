import type { SessionSummary } from '@howlness/protocol';

/** The tooltip of the stale-plan mark, in the session header and in the rail. */
export const PLAN_STALE_TITLE = 'The plan shown here is not current — this session has worked since it was last updated';

/**
 * Whether a session should show the stale-plan mark. The engine decides whether a plan is out of date (it is the one
 * that sees the turn's tool calls and hand-offs, and it asks the agent to rewrite it); the summary's `planStale` is that
 * verdict, and this is only about whether this page has a plan to point a mark at:
 * - nothing to mark while no plan is on screen (a session that never wrote one) or on a run's temporary session;
 * - an archived session is not in the rail or the header.
 * A session that simply finished its plan normally is not flagged by the engine, so it shows no mark either.
 */
export function showsPlanStale(session: Pick<SessionSummary, 'planStale' | 'kind' | 'archivedAt' | 'goalStatus' | 'todosTotal'> | null | undefined): boolean {
  if (!session?.planStale) return false;
  if (session.archivedAt || session.kind === 'temporary') return false;
  return !!session.goalStatus || (session.todosTotal ?? 0) > 0;
}
