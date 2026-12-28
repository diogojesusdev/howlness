import type { DesktopAttention, SessionSummary } from '@howlness/protocol';
import { needsYou } from './needsYou';
import { isHookSession } from './railSessions';

/**
 * The numbers the OS shows on the app's icon (ADR-0056), counted from the same sessions as the rail and the top bar so
 * the icon never disagrees with the window:
 * - `running`: what the top bar's running count says (passed in: the store owns it);
 * - `waiting`: the "Needs you" entries that wait on a question or a tool permission;
 * - `unread`: sessions whose last finished turn the user has not read (the rail's unread mark). Archived and hook
 *   sessions are not counted: the rail and the top bar leave them out too.
 */
export function attentionOf(
  sessions: readonly SessionSummary[],
  unread: (session: SessionSummary) => boolean,
  running: number,
): DesktopAttention {
  const waiting = needsYou(sessions, unread).filter((need) => need.kind === 'approval' || need.kind === 'question').length;
  const unreadCount = sessions.filter((session) => !session.archivedAt && !isHookSession(session) && unread(session)).length;
  return { running, waiting, unread: unreadCount };
}
