import { describe, expect, it } from 'vitest';
import { PULSE_LIMIT, pulseLoad } from './animations';

describe('pulseLoad', () => {
  it('keeps the full pulse up to eight working sessions and quiets it above', () => {
    expect(PULSE_LIMIT).toBe(8);
    expect(pulseLoad(0)).toBe('on');
    expect(pulseLoad(PULSE_LIMIT)).toBe('on');
    expect(pulseLoad(PULSE_LIMIT + 1)).toBe('quiet');
    expect(pulseLoad(20)).toBe('quiet');
  });
});
