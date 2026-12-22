import type { SessionSummary } from '@howlness/protocol';
import type { BoardRow } from './board';
import { needsYou } from './needs';

/** The sessions Stop ends in a row: the ones running, parents before their sub-agents. One that waits for the user is not running. */
export function stoppable(row: Pick<BoardRow, 'live'>): SessionSummary[] {
  return row.live.filter((session) => session.state === 'running' && !needsYou(session))
    .sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId));
}

/** "Stop 3 sessions in 2 changes?": what the user confirms. */
export function stopQuestion(rows: Array<Pick<BoardRow, 'live'>>): string {
  const counts = rows.map((row) => stoppable(row).length).filter((count) => count > 0);
  const sessions = counts.reduce((sum, count) => sum + count, 0);
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  return `Stop ${plural(sessions, 'session')} in ${plural(counts.length, 'change')}?`;
}

/** Stops them all; one that cannot be stopped does not hold the others. Resolves with why, for the ones that failed. */
export async function stopSessions(sessions: SessionSummary[], abort: (id: string) => Promise<unknown>): Promise<string[]> {
  const settled = await Promise.allSettled(sessions.map((session) => abort(session.id)));
  return settled.flatMap((result) => (result.status === 'rejected' ? [result.reason instanceof Error ? result.reason.message : String(result.reason)] : []));
}
