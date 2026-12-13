import { describe, expect, it } from 'vitest';
import { BOTTOM_SLACK, JUMP_SLACK, showJumpToLatest, followAfterScroll, followFor, isHistoryPress, mayStick, withFollow } from './chatScroll';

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
  it('is hidden while following, or with nothing to show', () => {
    expect(showJumpToLatest(true, 500, true)).toBe(false);
    expect(showJumpToLatest(false, 500, false)).toBe(false);
  });
  it('is hidden when the end is on screen even though following is off', () => {
    expect(showJumpToLatest(false, 0, true)).toBe(false);
    expect(showJumpToLatest(false, JUMP_SLACK, true)).toBe(false);
  });
  it('shows once the reader is scrolled away from the end', () => {
    expect(showJumpToLatest(false, JUMP_SLACK + 1, true)).toBe(true);
  });
});
