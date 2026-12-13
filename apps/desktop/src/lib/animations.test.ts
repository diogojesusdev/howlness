import { describe, expect, it } from 'vitest';
import { ANIMATIONS_DEFAULT, PULSE_LIMIT, parseAnimations, pulseLoad } from './animations';

describe('parseAnimations', () => {
  it('reads the three choices back', () => {
    expect(parseAnimations('on')).toBe('on');
    expect(parseAnimations('system')).toBe('system');
    expect(parseAnimations('off')).toBe('off');
  });

  it('defaults to forced on, which is what the user asked for', () => {
    expect(ANIMATIONS_DEFAULT).toBe('on');
    expect(parseAnimations(null)).toBe('on');
    expect(parseAnimations('')).toBe('on');
    expect(parseAnimations('OFF')).toBe('on');
    expect(parseAnimations('true')).toBe('on');
  });
});

describe('pulseLoad', () => {
  it('lets the marks pulse up to the limit and stops them above it', () => {
    expect(pulseLoad(0)).toBe('on');
    expect(pulseLoad(PULSE_LIMIT)).toBe('on');
    expect(pulseLoad(PULSE_LIMIT + 1)).toBe('limited');
    expect(pulseLoad(20)).toBe('limited');
  });
});
