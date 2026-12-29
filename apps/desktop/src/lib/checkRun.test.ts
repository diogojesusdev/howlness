import { describe, expect, it } from 'vitest';
import type { Preset } from '@howlness/protocol';
import { countsText, handoffPersonas } from './checkRun';

describe('countsText', () => {
  it('lists the severities that were found, highest first, and says nothing when none were', () => {
    expect(countsText({ high: 2, medium: 0, low: 1 })).toBe('2 high · 1 low');
    expect(countsText({ high: 0, medium: 0, low: 0 })).toBe('');
    expect(countsText(null)).toBe('');
  });
});

describe('handoffPersonas', () => {
  const preset = (id: string, extra: Partial<Preset> = {}): Preset => ({ id, name: id, description: '', ...extra });

  it('offers the developer first and never the read-only checker or a hidden persona', () => {
    const shown = handoffPersonas([preset('reviewer'), preset('checker'), preset('secret', { hidden: true }), preset('developer')]);
    expect(shown.map((item) => item.id)).toEqual(['developer', 'reviewer']);
  });
});
