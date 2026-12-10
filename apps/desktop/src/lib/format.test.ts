import { describe, expect, it } from 'vitest';
import { fmtCredits, fmtTokens, fmtUsd, preferredModel, shortModel } from './format';

describe('format helpers', () => {
  it('formats dollars at useful precision', () => {
    expect(fmtUsd(0)).toBe('$0.00');
    expect(fmtUsd(0.0004312)).toBe('$0.0004');
    expect(fmtUsd(0.25)).toBe('$0.250');
    expect(fmtUsd(12.3456)).toBe('$12.35');
    expect(fmtUsd(Number.NaN)).toBe('$0.00');
  });

  it('formats Copilot credits, unknown when nothing reported them', () => {
    expect(fmtCredits(1)).toBe('1 credit');
    expect(fmtCredits(0.25)).toBe('0.25 credits');
    expect(fmtCredits(12.3456)).toBe('12.35 credits');
    expect(fmtCredits(null)).toBe('— credits');
    expect(fmtCredits(undefined)).toBe('— credits');
    expect(fmtCredits(Number.NaN)).toBe('— credits');
  });

  it('formats token counts', () => {    expect(fmtTokens(0)).toBe('0');
    expect(fmtTokens(840)).toBe('840');
    expect(fmtTokens(12_400)).toBe('12k');
    expect(fmtTokens(1_500_000)).toBe('1.5M');
  });

  it('shortens model ids', () => {
    expect(shortModel('openrouter/anthropic/claude-sonnet-4.5')).toBe('claude sonnet-4.5');
    expect(shortModel(null)).toBe('no model');
  });

  it('prefers Sonnet 5.5 for a new session', () => {
    const models = [
      { provider: 'openrouter', id: 'anthropic/claude-sonnet-4.5' },
      { provider: 'openrouter', id: 'anthropic/claude-sonnet-5.5' },
    ];
    expect(preferredModel(models)).toBe('openrouter/anthropic/claude-sonnet-5.5');
    expect(preferredModel([{ provider: 'copilot', id: 'claude-sonnet-5-5' }])).toBe('copilot/claude-sonnet-5-5');
    expect(preferredModel([models[0]])).toBeNull();
  });
});
