import type { SessionSummary } from '@howlness/protocol';
import { awaitsApproval, launchedState } from './orchestration';
import { isHookSession } from './railSessions';

/** The states a folded rail section's one summary mark can show, most urgent first. */
export type SummaryState = 'needs' | 'failed' | 'running';

/** The one mark a rail section (a workspace row, a change group, the PR reviews group, the No workspace head) shows. */
export interface RailSummary {
  state: SummaryState;
  /** A `needs` session asks for a tool permission: the shield instead of the question mark. */
  approval: boolean;
  /** Tooltip and accessible name of the mark: what the most urgent session inside is doing. */
  title: string;
}

/** What a section's sessions add up to: the counts a summary mark is chosen from. */
export interface SummaryCounts {
  /** Sessions waiting on the user: a question or a tool approval. */
  needs: number;
  /** Among `needs`: the ones waiting on a tool approval. */
  approvals: number;
  /** Sessions that failed or were interrupted. */
  failed: number;
  running: number;
}

export const emptySummaryCounts = (): SummaryCounts => ({ needs: 0, approvals: 0, failed: 0, running: 0 });

/** Adds one session to `counts`. Archived sessions and hook runs carry no live state and never count. */
export function countSummarySession(counts: SummaryCounts, session: SessionSummary): void {
  if (session.archivedAt || isHookSession(session)) return;
  const state = launchedState(session);
  if (state === 'needs') {
    counts.needs += 1;
    if (awaitsApproval(session)) counts.approvals += 1;
  } else if (state === 'error') {
    counts.failed += 1;
  } else if (state === 'running') {
    counts.running += 1;
  }
}

/**
 * The mark a rail section shows for the sessions inside it: one mark with the most urgent state — `needs` (a question,
 * or the permission shield when a `needs` session asks for a tool approval), then `failed` (an error or an interrupted
 * turn), then `running`. Null when everything inside is idle or finished.
 */
export function summaryMark(counts: SummaryCounts): RailSummary | null {
  if (counts.needs > 0) {
    const approval = counts.approvals > 0;
    return { state: 'needs', approval, title: approval ? 'A session asks for a tool permission' : 'A session waits for your answer' };
  }
  if (counts.failed > 0) return { state: 'failed', approval: false, title: 'A session failed or was interrupted' };
  if (counts.running > 0) return { state: 'running', approval: false, title: 'A session is working' };
  return null;
}

/** `summaryMark` over a list of sessions (a change group, the PR reviews group, the No workspace head). */
export function railSummaryState(sessions: readonly SessionSummary[]): RailSummary | null {
  const counts = emptySummaryCounts();
  for (const session of sessions) countSummarySession(counts, session);
  return summaryMark(counts);
}
