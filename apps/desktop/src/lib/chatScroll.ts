/**
 * When the chat thread sticks to the bottom while the agent works. While following, only the reader's own actions
 * leave the end: a click in the history or a significant upward scroll (FOLLOW_STOP_PX), and a selection holds the
 * pin while it lasts. Layout changes, our own pins and programmatic jumps never stop following; a small upward
 * nudge keeps following and settles back at the end. Only scrolling back to the bottom, the "jump to latest"
 * control or sending a prompt turns following on again. Pure so it can be tested without a DOM.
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
 * Whether to offer "jump to latest": when the reader is not following and the end of the thread is out of view. A
 * following view is not left behind: a small scroll up settles back at the end, so it needs no button for that.
 */
export function showJumpToLatest(distanceFromEnd: number, hasContent: boolean, following: boolean): boolean {
  return hasContent && !following && distanceFromEnd > JUMP_SLACK;
}

/**
 * Whether a following view that is not at the end must be scrolled to it now: content grew, a thread was just opened
 * or its history just loaded. Not while the reader holds a selection in the thread or is scrolling it (moving it
 * would drop the selection or fight their hand).
 */
export function shouldRepin(follow: boolean, selecting: boolean, distanceFromEnd: number): boolean {
  return follow && !selecting && distanceFromEnd > 0;
}

/**
 * How far up (px, in total over one reader gesture) the reader must scroll before following stops: a bit more than a
 * 100 px mouse-wheel notch, about five lines of chat text. A trackpad nudge, a jump from late layout or a single
 * arrow key stays well under it; a few lines of a deliberate scroll, a PageUp/Home or a scrollbar drag goes past it.
 */
export const FOLLOW_STOP_PX = 96;

export interface ScrollReading {
  /** scrollTop now and at the previous scroll event. */
  top: number;
  lastTop: number;
  /** scrollHeight - scrollTop - clientHeight. */
  distance: number;
  /** Whether the reader is driving the scroll (wheel, keys, touch, scrollbar drag), not a layout change or our own scroll. */
  reader: boolean;
  /** Upward travel (px) already accumulated in this reader gesture while following. */
  up: number;
}

export interface FollowState {
  follow: boolean;
  /** Upward travel to carry into the next scroll event of the same gesture. */
  up: number;
}

/**
 * The follow state after a scroll event. Only a reader's own downward move to the bottom turns following back on, and
 * only their accumulated upward move of FOLLOW_STOP_PX turns it off. A layout change (a chapter folding, a prompt
 * being replaced) or a programmatic scroll never changes it, however far it drags scrollTop: that was the jump into
 * the middle of the conversation while a turn streamed.
 */
export function followAfterScroll(follow: boolean, reading: ScrollReading): FollowState {
  if (reading.distance <= BOTTOM_SLACK) {
    // Being at the bottom decides first for a following view: a turn's steps folding away shrinks the thread and
    // drags scrollTop down to the new bottom, which would otherwise read as the reader scrolling up. A reader who
    // reached the bottom by scrolling (or dragging the scrollbar) follows again; a layout shrink or a programmatic
    // jump passing the bottom of a view that was not following does not.
    return { follow: reading.reader ? true : follow, up: 0 };
  }
  if (!reading.reader) return { follow, up: follow ? reading.up : 0 };
  if (!follow) return { follow: false, up: 0 };
  // Up means scrollTop fell; scrolling back down within the gesture cancels that much of the upward travel.
  const up = Math.max(0, reading.up + (reading.lastTop - reading.top));
  return up >= FOLLOW_STOP_PX ? { follow: false, up: 0 } : { follow: true, up };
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
  if (target.closest('summary, .hl-chapter-head')) return true;
  return !target.closest('button, input, textarea, select, a');
}
