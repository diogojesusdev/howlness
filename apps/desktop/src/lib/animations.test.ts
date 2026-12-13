import { describe, expect, it } from 'vitest';
import { ANIMATIONS_DEFAULT, parseAnimations } from './animations';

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
