import type { SessionSummary, TimelineItem } from '@howlness/protocol';

/**
 * Whether the thread offers "The app stopped while this session was working" with Resume: only for a turn the engine
 * itself lost (a restart or a crash mid-turn), which leaves the session interrupted with `stoppedBy` absent. A stop the
 * user or the app asked for (`user`, `apply-now`) is deliberate, with or without its cancelled message in the thread
 * (the user can delete it), and a failed turn keeps its error row and Retry instead.
 */
export function showsResume(session: Pick<SessionSummary, 'state' | 'stoppedBy'> | null | undefined, last: Pick<TimelineItem, 'kind'> | null | undefined): boolean {
  if (session?.state !== 'interrupted' || session.stoppedBy) return false;
  return !!last && last.kind !== 'cancelled' && last.kind !== 'error';
}

/** Whether the user's own Stop is the last thing in the thread: its row then offers to go on with the same task. */
export function showsContinue(session: Pick<SessionSummary, 'state' | 'stoppedBy'> | null | undefined, last: Pick<TimelineItem, 'kind'> | null | undefined): boolean {
  return session?.state !== 'running' && session?.stoppedBy === 'user' && last?.kind === 'cancelled';
}
