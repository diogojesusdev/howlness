import { describe, expect, it } from 'vitest';
import { PULSE_LIMIT, pulseLoad } from './animations';

describe('pulseLoad', () => {
  it('lets the marks pulse up to the limit and stops them above it', () => {
    expect(pulseLoad(0)).toBe('on');
    expect(pulseLoad(PULSE_LIMIT)).toBe('on');
    expect(pulseLoad(PULSE_LIMIT + 1)).toBe('limited');
    expect(pulseLoad(20)).toBe('limited');
  });
});
