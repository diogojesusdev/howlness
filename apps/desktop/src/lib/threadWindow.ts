/**
 * A long conversation is drawn from its end: the newest rows at once, so a click on a session answers right away, and
 * the rows above them a few at a time while the page is idle. Drawing a chat of a thousand steps in one go blocked the
 * window for the better part of a second.
 */
export const FIRST_ROWS = 14;
/** Rows added per idle moment: few enough that typing and scrolling never wait for them. */
export const MORE_ROWS = 6;

/** How many of a session's newest rows are drawn. */
export interface DrawnRows {
  sessionId: string | null;
  count: number;
}

/** Rows at the top that are not drawn yet. Another session's count says nothing about this one. */
export function hiddenRows(total: number, sessionId: string | null, drawn: DrawnRows): number {
  return Math.max(0, total - (drawn.sessionId === sessionId ? drawn.count : FIRST_ROWS));
}
