import { describe, expect, it } from 'vitest';
import { pulseDelay } from './pulse';

const seconds = (delay: string) => Number(delay.replace(/^-|s$/g, ''));

describe('the running pulse delay', () => {
  it('keeps one session on its own beat and spreads different sessions out', () => {
    expect(pulseDelay('s1')).toBe(pulseDelay('s1'));
    const delays = new Set(Array.from({ length: 40 }, (_, index) => pulseDelay(`session-${index}`)));
    expect(delays.size).toBeGreaterThan(5);
  });

  it('stays inside the quiet stagger window', () => {
    for (let index = 0; index < 100; index++) {
      const value = seconds(pulseDelay(`session-${index}`));
      expect(value).toBeGreaterThanOrEqual(0.1);
      expect(value).toBeLessThanOrEqual(1.4);
      expect(pulseDelay(`session-${index}`)).toMatch(/^-\d\.\ds$/);
    }
  });
});
