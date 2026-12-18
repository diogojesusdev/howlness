import type { SessionSummary } from '@howlness/protocol';

/**
 * The OpenSpec stage sessions a newer one of the same stage has replaced. A change's Code review, Propose, Apply,
 * Sync, Update change, SonarQube … can be run again, and only the latest run says where the change stands: an older
 * one is still listed (it is history), but the rail strikes it through so nobody reads it as current.
 *
 * "The same stage" is the same stage of the same change in the same workspace, with the same subject: a Runbook for
 * one repo on the Local Env and a Runbook for another repo or the K8S Env are different things, and neither replaces
 * the other. A stage that runs once per change has no subject, so its runs replace each other as before. Archived
 * sessions and sub-agents (workers of another session) are not stage runs of their own, so they neither supersede nor
 * are superseded.
 *
 * The engine now archives the older finished run of a stage when a newer one starts, so a run it can still strike is
 * one a newer start has not reached yet: two runs written before that rule (the rail keeps the record honest), or an
 * older run that was working or waiting when the newer one started, which the engine refuses to start over.
 */
export function supersededStageSessions(sessions: readonly SessionSummary[]): Set<string> {
  const newest = new Map<string, SessionSummary>();
  const stageRuns = sessions.filter((session) => session.openspec?.stage && !session.archivedAt && !session.parentId);
  const keyOf = (session: SessionSummary) => `${session.scopeId}\n${session.openspec!.change}\n${session.openspec!.stage}\n${session.openspec!.subject ?? ''}`;
  for (const session of stageRuns) {
    const best = newest.get(keyOf(session));
    if (!best || Date.parse(session.createdAt) > Date.parse(best.createdAt)) newest.set(keyOf(session), session);
  }
  return new Set(stageRuns.filter((session) => newest.get(keyOf(session)) !== session).map((session) => session.id));
}
