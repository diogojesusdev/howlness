/**
 * When the chat thread sticks to the bottom while the agent works. The reader's own actions always win: reading
 * history (scrolling up, clicking, selecting, expanding an entry) turns following off, and only scrolling back to
 * the bottom, the "jump to latest" control or sending a prompt turns it on again. Pure so it can be tested without
 * a DOM.
 */

/** How close to the bottom (px) counts as "at the bottom" when the reader scrolls there. */
export const BOTTOM_SLACK = 8;

/** What a scroll box reports of itself: `scrollHeight`, `scrollTop` and `clientHeight`. */
export interface ScrollBox {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}

/** How far the view sits from the end of the thread (px, never negative): 0 is the bottom, where following keeps it. */
export function endDistance(box: ScrollBox): number {
  return Math.max(0, box.scrollHeight - box.scrollTop - box.clientHeight);
}

/** How far from the end (px) the reader may be before the "Latest" control is worth showing: a few lines of slack. */
export const JUMP_SLACK = 24;

/**
 * Whether to offer "jump to latest": whenever the end of the thread is out of view, whatever the follow flag says.
 * (A follow flag that is on while the view sits away from the end is a view nothing is scrolling: it needs the
 * button as much as one the reader scrolled away. `shouldRepin` is what brings a following view back.)
 */
export function showJumpToLatest(distanceFromEnd: number, hasContent: boolean): boolean {
  return hasContent && distanceFromEnd > JUMP_SLACK;
}

/**
 * Whether a following view that is not at the end must be scrolled to it now: content grew, a thread was just opened
 * or its history just loaded. Not while the reader holds a selection in the thread (moving it would drop the selection).
 */
export function shouldRepin(follow: boolean, selecting: boolean, distanceFromEnd: number): boolean {
  return follow && !selecting && distanceFromEnd > 0;
}

export interface ScrollReading {
  /** scrollTop now and at the previous scroll event. */
  top: number;
  lastTop: number;
  /** scrollHeight - scrollTop - clientHeight. */
  distance: number;
}

/** The follow flag after a scroll event. Our own scrolling only ever moves down to the bottom. */
export function followAfterScroll(follow: boolean, reading: ScrollReading): boolean {
  // Being at the bottom decides first: a turn's steps folding away when it ends shrinks the thread and drags
  // scrollTop down to the new bottom, which would otherwise read as the reader scrolling up.
  if (reading.distance <= BOTTOM_SLACK) return true;
  if (reading.top < reading.lastTop - 1) return false;
  return follow;
}

/** Whether the thread may be pinned to the bottom right now. A selection inside the thread blocks it too. */
export function mayStick(follow: boolean, selecting: boolean): boolean {
  return follow && !selecting;
}

/**
 * Following is per session, so a thread keeps it across a switch: `flags` holds only the sessions that differ from
 * the default, and a session nobody scrolled up in follows.
 */
export function followFor(flags: Record<string, boolean>, sessionId: string | null): boolean {
  return sessionId ? flags[sessionId] ?? true : true;
}

/** The flag map with one session's follow recorded; the same map when it already says that. */
export function withFollow(flags: Record<string, boolean>, sessionId: string, follow: boolean): Record<string, boolean> {
  return followFor(flags, sessionId) === follow ? flags : { ...flags, [sessionId]: follow };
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
