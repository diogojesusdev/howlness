import type { SessionSummary } from '@howlness/protocol';

/**
 * An OpenSpec workspace nobody has worked in yet: no change, open or archived, and no session that ever ran. It opens on
 * one message box (the Workspace Master's own composer); the panel, the change picker and the other views come with the
 * first work, and stay in More until then.
 */
export function isFirstStart(input: {
  openspec: boolean;
  /** Null until the changes were read: then nothing is known, so nothing is hidden. */
  changes: { open: number; archived: number } | null;
  sessions: ReadonlyArray<Pick<SessionSummary, 'state' | 'lastTurnEndedAt' | 'hasQuestions'>>;
}): boolean {
  if (!input.openspec || !input.changes || input.changes.open || input.changes.archived) return false;
  return input.sessions.every((session) => session.state === 'idle' && !session.lastTurnEndedAt && !session.hasQuestions);
}
