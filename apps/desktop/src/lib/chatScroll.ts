/**
 * When the chat thread sticks to the bottom while the agent works. The reader's own actions always win: reading
 * history (scrolling up, clicking, selecting, expanding an entry) turns following off, and only scrolling back to
 * the bottom or the "jump to latest" control turns it on again. Pure so it can be tested without a DOM.
 */

/** How close to the bottom (px) counts as "at the bottom" when the reader scrolls there. */
export const BOTTOM_SLACK = 8;

export interface ScrollReading {
  /** scrollTop now and at the previous scroll event. */
  top: number;
  lastTop: number;
  /** scrollHeight - scrollTop - clientHeight. */
  distance: number;
}

/** The follow flag after a scroll event. Our own scrolling only ever moves down to the bottom. */
export function followAfterScroll(follow: boolean, reading: ScrollReading): boolean {
  if (reading.top < reading.lastTop - 1) return false;
  if (reading.distance <= BOTTOM_SLACK) return true;
  return follow;
}

/** Whether the thread may be pinned to the bottom right now. A selection inside the thread blocks it too. */
export function mayStick(follow: boolean, selecting: boolean): boolean {
  return follow && !selecting;
}

/**
 * Whether a press inside the thread means the reader is working with the history (reading, selecting, expanding an
 * entry, grabbing the scrollbar) rather than answering the agent. Buttons and fields (approve, answer, retry) do not
 * count, except the ones that fold history open or shut.
 */
export function isHistoryPress(target: { closest(selector: string): unknown } | null): boolean {
  if (!target) return true;
  if (target.closest('summary, .hl-process-head, .hl-toolrun-head')) return true;
  return !target.closest('button, input, textarea, select, a');
}
