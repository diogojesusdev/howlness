import type { SessionSummary } from '@howlness/protocol';

/** A session and the workspace it belongs to. */
export interface SessionPlace {
  id: string;
  scopeId: string;
}

/** How many sessions the return history remembers. */
export const RETURN_HISTORY = 20;

/**
 * The sessions the user was in, newest first, one entry per session and capped: the store records every session it
 * selects. Deleting or archiving the open session walks this list back (see `sessionReturn`).
 */
export function visitSession(history: readonly SessionPlace[], place: SessionPlace): SessionPlace[] {
  return [place, ...history.filter((entry) => entry.id !== place.id)].slice(0, RETURN_HISTORY);
}

/** A session a user can be in: not archived, and not a review, temporary, child or hook-run session. */
export function isVisibleSession(session: SessionSummary): boolean {
  return !session.archivedAt && session.kind !== 'review' && session.kind !== 'temporary' && !session.temporary && !session.parentId && !session.hookRun;
}

/**
 * Where deleting or archiving the open session sends the user: back to the previous session they were in that is
 * still there, else the workspace's remaining session with the most recent activity. A session in `removed` is on
 * its way out even while the app's state still lists it, so it is never chosen. Null only when nothing is left.
 */
export function sessionReturn(input: {
  history: readonly SessionPlace[];
  /** The sessions going away (deleted or archived): never a destination. */
  removed: readonly string[];
  /** Every session the app knows, any workspace. */
  sessions: readonly SessionSummary[];
  /** The workspace the user is in: the fallback picks from its sessions. */
  scopeId: string | null;
}): SessionPlace | null {
  const gone = new Set(input.removed);
  const available = new Map<string, SessionSummary>();
  for (const session of input.sessions) {
    if (gone.has(session.id) || !isVisibleSession(session)) continue;
    available.set(session.id, session);
  }
  for (const place of input.history) {
    const session = available.get(place.id);
    if (session) return { id: session.id, scopeId: session.scopeId };
  }
  const left = [...available.values()].filter((session) => session.scopeId === input.scopeId);
  left.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return left[0] ? { id: left[0].id, scopeId: left[0].scopeId } : null;
}
