import type { SessionSummary } from '@howlness/protocol';
import { orderedSessions } from './railOrder';

/**
 * The sessions of the app's own folder — the ones that belong to no repo or folder — split the way the rail's
 * "No workspace" section shows them. It is not a workspace, so it has no lead card and no change groups, and the
 * engine refuses to make a Workspace Master for it, so one an older install left there is not listed.
 */
export interface NoWorkspaceSessions {
  /** The open sessions, in the rail's own order. */
  live: SessionSummary[];
  /** The PR review sessions, newest updated first. */
  reviews: SessionSummary[];
  /** The archived ones, newest archived first. */
  archived: SessionSummary[];
}

const EMPTY: NoWorkspaceSessions = { live: [], reviews: [], archived: [] };

/**
 * `search` narrows all three lists by title, as the rail's search does for a repo or folder; an empty one
 * leaves them whole. `order` is the rail order the user dragged the section's rows into, if any.
 */
export function noWorkspaceSessions(
  sessions: readonly SessionSummary[],
  scopeId: string | null,
  order?: readonly string[],
  search = '',
): NoWorkspaceSessions {
  if (!scopeId) return EMPTY;
  const live: SessionSummary[] = [];
  const reviews: SessionSummary[] = [];
  const archived: SessionSummary[] = [];
  for (const session of sessions) {
    if (session.scopeId !== scopeId || session.kind === 'workspace-master') continue;
    if (session.archivedAt) archived.push(session);
    else if (session.kind === 'review') reviews.push(session);
    else live.push(session);
  }
  reviews.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  archived.sort((a, b) => Date.parse(b.archivedAt ?? '') - Date.parse(a.archivedAt ?? ''));
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list: SessionSummary[]) => (words.length === 0
    ? list
    : list.filter((session) => words.every((word) => (session.title ?? '').toLowerCase().includes(word))));
  return { live: shown(orderedSessions(live, order)), reviews: shown(reviews), archived: shown(archived) };
}
