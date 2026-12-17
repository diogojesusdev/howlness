import { describe, expect, it } from 'vitest';
import { contextTiers, fmtContext, fmtCredits, fmtDuration, fmtSpent, fmtTokens, fmtUsd, fmtUsdCents, preferredModel, shortModel } from './format';

describe('format helpers', () => {
  it('formats dollars at useful precision', () => {
    expect(fmtUsd(0)).toBe('$0.00');
    expect(fmtUsd(0.0004312)).toBe('$0.0004');
    expect(fmtUsd(0.25)).toBe('$0.250');
    expect(fmtUsd(12.3456)).toBe('$12.35');
    expect(fmtUsd(Number.NaN)).toBe('$0.00');
  });

  it('formats a total to the cent, and says so when it is under one', () => {
    expect(fmtUsdCents(0)).toBe('$0.00');
    expect(fmtUsdCents(0.004)).toBe('<$0.01');
    expect(fmtUsdCents(0.016)).toBe('$0.02');
    expect(fmtUsdCents(12.3456)).toBe('$12.35');
    expect(fmtUsdCents(Number.NaN)).toBe('$0.00');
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

describe('fmtContext', () => {
  it('rounds to whole k below 1M and one decimal M above', () => {
    expect(fmtContext(1_048_576)).toBe('1M');
    expect(fmtContext(1_000_000)).toBe('1M');
    expect(fmtContext(999_999)).toBe('1M');
    expect(fmtContext(1_500_000)).toBe('1.5M');
    expect(fmtContext(2_097_152)).toBe('2.1M');
    expect(fmtContext(131_072)).toBe('131k');
    expect(fmtContext(128_000)).toBe('128k');
    expect(fmtContext(163_840)).toBe('164k');
    expect(fmtContext(200_000)).toBe('200k');
    expect(fmtContext(512)).toBe('512');
  });
  it('is empty for missing sizes', () => {
    expect(fmtContext(0)).toBe('');
    expect(fmtContext(NaN)).toBe('');
  });
});

describe('contextTiers', () => {
  it('lists each ceiling once below a 1M window', () => {
    expect(contextTiers(1_048_576)).toEqual([32_000, 64_000, 128_000, 200_000, 256_000, 512_000]);
  });
  it('keeps a 1M tier when the window is larger', () => {
    expect(contextTiers(2_097_152)).toEqual([32_000, 64_000, 128_000, 200_000, 256_000, 512_000, 1_000_000]);
  });
  it('keeps tiers that read differently from a smaller maximum', () => {
    expect(contextTiers(131_072)).toEqual([32_000, 64_000, 128_000]);
    expect(contextTiers(524_288)).toEqual([32_000, 64_000, 128_000, 200_000, 256_000, 512_000]);
    expect(contextTiers(163_840)).toEqual([32_000, 64_000, 128_000]);
  });
  it('is empty without a window, and never offers the maximum itself', () => {
    expect(contextTiers(null)).toEqual([]);
    expect(contextTiers(0)).toEqual([]);
    expect(contextTiers(32_000)).toEqual([]);
    expect(contextTiers(33_000)).toEqual([32_000]);
  });
});

describe('fmtSpent', () => {
  it('shows credits when any were spent, short, else dollars, and nothing for no spend', () => {
    expect(fmtSpent({ usd: 0, credits: 648.92 })).toBe('649 cr');
    expect(fmtSpent({ usd: 1.2, credits: 12.44 })).toBe('12.4 cr');
    expect(fmtSpent({ usd: 3.456 })).toBe('$3.46');
    expect(fmtSpent({ usd: 0 })).toBe('');
    expect(fmtSpent(undefined)).toBe('');
  });
});

describe('fmtDuration', () => {
  it('shows hours, minutes and seconds once the duration is long enough', () => {
    expect(fmtDuration(850)).toBe('850ms');
    expect(fmtDuration(9_340)).toBe('9.3s');
    expect(fmtDuration(12_340)).toBe('12s');
    expect(fmtDuration(65_000)).toBe('1m 5s');
    expect(fmtDuration(294_000)).toBe('4m 54s');
    expect(fmtDuration(3_600_000)).toBe('1h 0m 0s');
    expect(fmtDuration(3_725_000)).toBe('1h 2m 5s');
  });

  it('rolls rounded seconds into the next minute and hour', () => {
    expect(fmtDuration(59_600)).toBe('1m 0s');
    expect(fmtDuration(3_599_600)).toBe('1h 0m 0s');
  });

  it('is empty for unusable values', () => {
    expect(fmtDuration(Number.NaN)).toBe('');
    expect(fmtDuration(-1)).toBe('');
    expect(fmtDuration(Infinity)).toBe('');
  });
});
