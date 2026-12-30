import { describe, expect, it } from 'vitest';
import { BOTTOM_SLACK, FOLLOW_STOP_PX, JUMP_SLACK, endDistance, shouldRepin, showJumpToLatest, followAfterScroll, followFor, isHistoryPress, mayStick, withFollow } from './chatScroll';

/** A scroll event the reader drives, with nothing scrolled up yet in this gesture. */
const reader = (follow: boolean, top: number, lastTop: number, distance: number, up = 0) =>
  followAfterScroll(follow, { top, lastTop, distance, reader: true, up });

/** A scroll event the app, a layout change or a programmatic jump caused. */
const layout = (follow: boolean, top: number, lastTop: number, distance: number, up = 0) =>
  followAfterScroll(follow, { top, lastTop, distance, reader: false, up });

describe('releasing a selection pins again', () => {
  // A selection in the thread holds the pin back without touching `follow`; the moment it is gone the view must go
  // back to the end, or a following thread sits behind with "Latest" up until something else happens to move it.
  it('repins as soon as nothing is selected', () => {
    expect(shouldRepin(true, true, 400)).toBe(false);
    expect(shouldRepin(true, false, 400)).toBe(true);
  });

  it('leaves a reader who is not following alone', () => {
    expect(shouldRepin(false, false, 400)).toBe(false);
  });
});

describe('followAfterScroll', () => {
  it('stops following once the reader has scrolled up a significant amount', () => {
    expect(reader(true, 400, 900, 500).follow).toBe(false);
    expect(reader(true, 900 - FOLLOW_STOP_PX, 900, 300).follow).toBe(false);
  });

  it('keeps following through a small upward nudge and carries the travel into the next event', () => {
    expect(reader(true, 950, 1000, 300)).toEqual({ follow: true, up: 50 });
    // The gesture goes past the threshold on its next small move of the same scroll.
    expect(reader(true, 904, 950, 300, 50)).toEqual({ follow: false, up: 0 });
  });

  it('cancels upward travel when the reader scrolls back down within the gesture', () => {
    expect(reader(true, 1020, 1000, 300, 50)).toEqual({ follow: true, up: 30 });
  });

  it('never stops following on a layout change or a programmatic scroll, however far it drags the view', () => {
    // A chapter folding or a prompt row being replaced can clamp scrollTop up by hundreds of pixels while the end
    // moves; reading that as the reader scrolling back was the jump into the middle of the conversation.
    expect(layout(true, 400, 900, 500)).toEqual({ follow: true, up: 0 });
    expect(layout(true, 700, 1400, 0)).toEqual({ follow: true, up: 0 });
    expect(layout(true, 1000, 900, 0)).toEqual({ follow: true, up: 0 });
  });

  it('keeps following when our own scroll to the bottom fires an event', () => {
    expect(layout(true, 1000, 900, 0).follow).toBe(true);
  });

  it('keeps following when a finished turn folding away drags the view down to the new bottom', () => {
    expect(layout(true, 700, 1400, 0).follow).toBe(true);
  });

  it('does not treat a one-pixel rounding wobble as scrolling up', () => {
    expect(reader(true, 999.5, 1000, 0.5).follow).toBe(true);
  });

  it('keeps not following while the reader is mid-history, even if they scroll down a little', () => {
    expect(reader(false, 500, 400, 300)).toEqual({ follow: false, up: 0 });
  });

  it('resumes only when the reader reaches the bottom', () => {
    expect(reader(false, 900, 800, BOTTOM_SLACK)).toEqual({ follow: true, up: 0 });
    expect(reader(false, 900, 800, BOTTOM_SLACK + 1)).toEqual({ follow: false, up: 0 });
  });

  it('does not resume just because a layout shrink or a programmatic jump passes the bottom', () => {
    // A view that was not following stays put; only the reader's own move back to the end turns following on again.
    expect(layout(false, 900, 800, BOTTOM_SLACK).follow).toBe(false);
    expect(layout(false, 700, 1400, 0).follow).toBe(false);
  });
});

describe('mayStick', () => {
  it('sticks only while following and nothing is selected', () => {
    expect(mayStick(true, false)).toBe(true);
    expect(mayStick(true, true)).toBe(false);
    expect(mayStick(false, false)).toBe(false);
  });
});

describe('followFor and withFollow', () => {
  it('follows a session nothing is recorded for, and the new-session thread', () => {
    expect(followFor({}, 's1')).toBe(true);
    expect(followFor({ s1: false }, 's2')).toBe(true);
    expect(followFor({ s1: false }, null)).toBe(true);
  });

  it('reads a session back the way the reader left it, without touching the others', () => {
    const flags = withFollow({}, 's1', false);
    expect(followFor(flags, 's1')).toBe(false);
    expect(followFor(flags, 's2')).toBe(true);
  });

  it('keeps the same map when nothing changes, so writing it cannot loop', () => {
    const flags = { s1: false };
    expect(withFollow(flags, 's1', false)).toBe(flags);
    expect(withFollow(flags, 's1', true)).not.toBe(flags);
  });
});

describe('isHistoryPress', () => {
  const target = (...selectors: string[]) => ({ closest: (selector: string) => (selectors.some((own) => selector.split(',').map((part) => part.trim()).includes(own)) ? {} : null) });

  it('counts text, summaries and fold headers as reading the history', () => {
    expect(isHistoryPress(target())).toBe(true);
    expect(isHistoryPress(target('summary'))).toBe(true);
    expect(isHistoryPress(target('.hl-chapter-head', 'button'))).toBe(true);
  });

  it('does not pause the view when answering the agent with a button or a field', () => {
    expect(isHistoryPress(target('button'))).toBe(false);
    expect(isHistoryPress(target('textarea'))).toBe(false);
  });
});

describe('showJumpToLatest', () => {
  it('is hidden with nothing to show', () => {
    expect(showJumpToLatest(500, false, false)).toBe(false);
    expect(showJumpToLatest(500, false, true)).toBe(false);
  });
  it('is hidden when the end is on screen', () => {
    expect(showJumpToLatest(0, true, false)).toBe(false);
    expect(showJumpToLatest(JUMP_SLACK, true, false)).toBe(false);
  });
  it('shows when the reader is not following and the end is out of view', () => {
    expect(showJumpToLatest(JUMP_SLACK + 1, true, false)).toBe(true);
  });
  it('stays hidden while following: a small scroll up settles back at the end on its own', () => {
    expect(showJumpToLatest(JUMP_SLACK + 1, true, true)).toBe(false);
    expect(showJumpToLatest(500, true, true)).toBe(false);
  });
});

describe('endDistance', () => {
  it('is 0 at the bottom, the distance that is left, and never negative', () => {
    expect(endDistance({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 })).toBe(0);
    expect(endDistance({ scrollHeight: 1000, scrollTop: 300, clientHeight: 400 })).toBe(300);
    // a thread shorter than its box: there is nothing to scroll, so nothing is left to reach
    expect(endDistance({ scrollHeight: 200, scrollTop: 0, clientHeight: 400 })).toBe(0);
    // a browser can overshoot the end by a fraction of a pixel: that is the end too
    expect(endDistance({ scrollHeight: 1000, scrollTop: 600.5, clientHeight: 400 })).toBe(0);
  });
  it('feeds shouldRepin: at the end there is nothing to pin, away from it a following view is pinned', () => {
    expect(shouldRepin(true, false, endDistance({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }))).toBe(false);
    expect(shouldRepin(true, false, endDistance({ scrollHeight: 1000, scrollTop: 300, clientHeight: 400 }))).toBe(true);
  });
});

describe('shouldRepin', () => {
  it('brings a following view that is away from the end back to it', () => {
    expect(shouldRepin(true, false, 300)).toBe(true);
  });
  it('leaves a view at the end, a reader who scrolled away, and a selection alone', () => {
    expect(shouldRepin(true, false, 0)).toBe(false);
    expect(shouldRepin(false, false, 300)).toBe(false);
    expect(shouldRepin(true, true, 300)).toBe(false);
  });
});
