import type { SessionSummary } from '@howlness/protocol';
import { launchedState, leadRole } from './orchestration';
import { isVisibleSession } from './sessionReturn';

/**
 * The session a workspace opens by itself.
 *
 * 1. The session the user last had open there (the id the workspace remembered when they picked it), while it is
 *    still valid — unchanged from before.
 * 2. Otherwise the most relevant session on offer, ranked by `autoOpenRank`, so a workspace never opens on an empty
 *    pane with a forever spinner.
 *
 * A workspace with nothing to open gets null, and the pane says it has no session yet.
 *
 * It still never falls back to the newest session. That fallback was removed (commit d77c0d30) because after an
 * Workspace Master started work, the newest session was exactly the one it had just launched, so coming back to the
 * window looked like being moved into a new session the user never asked for. The ranking keeps that lesson: a
 * session a Workspace Master launched is the last choice, behind every user-facing one, unless it is waiting on the user
 * or nothing else is left.
 */
export function sessionToRestore(sessions: readonly SessionSummary[], remembered: string | null): SessionSummary | null {
  const open = sessions.filter(isVisibleSession);
  if (remembered) {
    const found = open.find((session) => session.id === remembered);
    if (found) return found;
  }
  return autoOpen(open);
}

/**
 * Which session on offer a workspace opens when it has none remembered, lower wins:
 *
 * 0. A session waiting on the user (as the app marks it: `launchedState === 'needs'`, which covers `state === 'needs'`
 *    and a question or permission open on a running turn), where the question is the user's, not one a launched session
 *    asked of its parent through `questionFor`, and that the user can call their own (not started by a Workspace Master):
 *    the only state that needs the user to do something.
 * 1. Such a waiting session started by the Workspace Master. Attention outranks the d77c0d30 demotion: the user is the
 *    only one who can unblock it, wherever it came from.
 * 2. The workspace's Workspace Master (`leadRole === 'workspace-master'`): the lead the user talks to, and where work it
 *    launched is reported. A Change Master is not the workspace's lead, so it ranks with ordinary sessions.
 * 3. An ordinary session the user can call their own (no `launchedBy`): a Change Master, a stage run, a plain work
 *    session, or one continued from another.
 * 4. A session a Workspace Master launched (`launchedBy`) that the user never had open — the d77c0d30 case: a worker's
 *    session is reached from the rail or the lead's card, not by opening the app. It still opens when it is the only
 *    thing left, which beats an empty pane.
 *
 * Within one rank the most recently updated (`updatedAt`) wins.
 */
export function autoOpenRank(session: SessionSummary): number {
  const waitsOnUser = launchedState(session) === 'needs' && !session.questionFor;
  if (waitsOnUser) return session.launchedBy ? 1 : 0;
  if (leadRole(session) === 'workspace-master') return 2;
  return session.launchedBy ? 4 : 3;
}

/** The best-ranked session on offer, or null when there is none. */
function autoOpen(open: readonly SessionSummary[]): SessionSummary | null {
  let best: SessionSummary | null = null;
  let bestRank = Number.POSITIVE_INFINITY;
  let bestAt = Number.NEGATIVE_INFINITY;
  for (const session of open) {
    const rank = autoOpenRank(session);
    const at = Date.parse(session.updatedAt) || 0;
    if (!best || rank < bestRank || (rank === bestRank && at > bestAt)) {
      best = session;
      bestRank = rank;
      bestAt = at;
    }
  }
  return best;
}
