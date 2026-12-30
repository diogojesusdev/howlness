import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '@howlness/protocol';
import { effortLevels, effortValue, GENERIC_EFFORTS } from './modelEffort';

const model = (provider: string, id: string, thinkingLevels: string[]): ModelInfo => ({
  provider, id, name: id, thinkingLevels, contextWindow: null, maxTokens: null, reasoning: true, pricing: null,
});
const models = [
  model('copilot', 'fusion', ['standard', 'high', 'max']),
  model('example', 'normal', ['low', 'medium', 'high']),
];

describe('model effort', () => {
  it('uses the Fusion tiers and maps the previous effort the same way as the engine', () => {
    expect(effortLevels(models, 'copilot/fusion')).toEqual(['standard', 'high', 'max']);
    expect(effortValue(models, 'copilot/fusion', 'medium')).toBe('standard');
    expect(effortValue(models, 'copilot/fusion', 'xhigh')).toBe('high');
    expect(effortValue(models, 'copilot/fusion', 'max')).toBe('max');
  });

  it('uses another model’s own levels and clamps a changed model’s effort', () => {
    expect(effortLevels(models, 'example/normal')).toEqual(['low', 'medium', 'high']);
    expect(effortValue(models, 'example/normal', 'max')).toBe('high');
    expect(effortValue(models, 'example/normal', 'off')).toBe('low');
  });

  it('keeps the generic choices and saved effort for an unknown model', () => {
    expect(effortLevels(models, '')).toEqual(GENERIC_EFFORTS);
    expect(effortValue(models, 'unknown', 'medium')).toBe('medium');
    expect(effortValue(models, '', 'standard')).toBe('medium');
  });
});
