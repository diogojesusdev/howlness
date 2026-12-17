import { describe, expect, it } from 'vitest';
import { replyTime } from './replyTime';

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
});
