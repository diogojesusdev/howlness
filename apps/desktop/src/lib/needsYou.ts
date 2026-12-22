import type { SessionSummary } from '@howlness/protocol';
import { awaitsApproval, launchedState } from './orchestration';
import { isHookSession } from './railSessions';

/** Why a session is in the "Needs you" list, most urgent first. */
export type NeedKind = 'approval' | 'question' | 'failed' | 'review';
export interface Need { session: SessionSummary; kind: NeedKind; text: string }

const ORDER: NeedKind[] = ['approval', 'question', 'failed', 'review'];
const TEXT: Record<NeedKind, string> = {
  approval: 'Asks to use a tool',
  question: 'Has a question for you',
  failed: 'Stopped with an error',
  review: 'Review is ready to read',
};

/**
 * Everything waiting on the user, in every workspace: tool permissions, questions, and what failed or finished a review
 * since it was last read. A question asked of another session is answered there, so it is not here.
 */
export function needsYou(sessions: readonly SessionSummary[], unread: (session: SessionSummary) => boolean): Need[] {
  const list: Need[] = [];
  for (const session of sessions) {
    if (session.archivedAt || isHookSession(session)) continue;
    const state = launchedState(session);
    const kind: NeedKind | null = state === 'needs' ? (session.questionFor ? null : awaitsApproval(session) ? 'approval' : 'question')
      : !unread(session) ? null
      : state === 'error' ? 'failed'
      : session.reviewId && state !== 'running' ? 'review' : null;
    if (kind) list.push({ session, kind, text: TEXT[kind] });
  }
  return list.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.session.updatedAt.localeCompare(a.session.updatedAt));
}
