import { describe, expect, it } from 'vitest';
import { BOTTOM_SLACK, JUMP_SLACK, endDistance, shouldRepin, showJumpToLatest, followAfterScroll, followFor, isHistoryPress, mayStick, withFollow } from './chatScroll';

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
  it('stops following as soon as the reader scrolls up', () => {
    expect(followAfterScroll(true, { top: 400, lastTop: 900, distance: 500 })).toBe(false);
  });

  it('keeps not following while the reader is mid-history, even if content grows or they scroll down a little', () => {
    expect(followAfterScroll(false, { top: 500, lastTop: 400, distance: 300 })).toBe(false);
  });

  it('resumes only when the reader reaches the bottom', () => {
    expect(followAfterScroll(false, { top: 900, lastTop: 800, distance: BOTTOM_SLACK })).toBe(true);
    expect(followAfterScroll(false, { top: 900, lastTop: 800, distance: BOTTOM_SLACK + 1 })).toBe(false);
  });

  it('keeps following when our own scroll to the bottom fires an event', () => {
    expect(followAfterScroll(true, { top: 1000, lastTop: 900, distance: 0 })).toBe(true);
  });

  it('keeps following when a finished turn folding away drags the view down to the new bottom', () => {
    expect(followAfterScroll(true, { top: 700, lastTop: 1400, distance: 0 })).toBe(true);
  });

  it('does not treat a one-pixel rounding wobble as scrolling up', () => {
    expect(followAfterScroll(true, { top: 999.5, lastTop: 1000, distance: 0.5 })).toBe(true);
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
    expect(isHistoryPress(target('.hl-toolrun-head', 'button'))).toBe(true);
  });

  it('does not pause the view when answering the agent with a button or a field', () => {
    expect(isHistoryPress(target('button'))).toBe(false);
    expect(isHistoryPress(target('textarea'))).toBe(false);
  });
});

describe('showJumpToLatest', () => {
  it('is hidden with nothing to show', () => {
    expect(showJumpToLatest(500, false)).toBe(false);
  });
  it('is hidden when the end is on screen', () => {
    expect(showJumpToLatest(0, true)).toBe(false);
    expect(showJumpToLatest(JUMP_SLACK, true)).toBe(false);
  });
  it('shows whenever the end is out of view, following or not', () => {
    expect(showJumpToLatest(JUMP_SLACK + 1, true)).toBe(true);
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
