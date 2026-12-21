import { describe, expect, it } from 'vitest';
import { replyTail, replyTime } from './replyTime';

describe('the generation time of a reply', () => {
  it('formats a measured duration and explains it in the tooltip', () => {
    expect(replyTime(9_340)).toEqual({ text: '9.3s', tip: 'Time the model took to generate this reply: 9.3s' });
    expect(replyTime(12_340)?.text).toBe('12s');
    expect(replyTime(65_000)?.text).toBe('1m 5s');
    expect(replyTime(850)?.text).toBe('850ms');
  });

  it('shows nothing when the backend did not measure a duration', () => {
    expect(replyTime(undefined)).toBeNull();
    expect(replyTime(null)).toBeNull();
    expect(replyTime(Number.NaN)).toBeNull();
    expect(replyTime(-1)).toBeNull();
  });

  it('explains the whole turn in the tooltip when the engine measured it', () => {
    expect(replyTime(45_200, true)).toEqual({ text: '45s', tip: 'Time the whole turn took, from the prompt to this reply: 45s' });
  });
});

describe('the tail of a reply', () => {
  it('prefers the whole turn over the model generation', () => {
    expect(replyTail({ durationMs: 1_900, turnMs: 45_200 })).toEqual({ ms: 45_200, wholeTurn: true });
    expect(replyTail({ durationMs: 1_900 })).toEqual({ ms: 1_900, wholeTurn: false });
  });

  it('shows nothing when neither figure is a measured duration', () => {
    expect(replyTail({})).toBeNull();
    expect(replyTail({ durationMs: null, turnMs: undefined })).toBeNull();
    expect(replyTail({ durationMs: Number.NaN, turnMs: -1 })).toBeNull();
  });
});
