import { describe, expect, it } from 'vitest';
import { contextChoiceOptions, contextFitting, contextSelectFields, contextSelectValue } from './stageContext';

describe('settings context choice', () => {
  it('lists the empty choice, what the model allows, then a saved value that no longer fits', () => {
    const values = (options: Array<{ value: string }>) => options.map((option) => option.value);
    expect(values(contextChoiceOptions({ copilot: true, current: '', emptyLabel: 'x' }))).toEqual(['', 'default', 'long_context']);
    const pi = contextChoiceOptions({ copilot: false, contextWindow: 200_000, current: '1000000', emptyLabel: 'Each one\'s own' });
    expect(pi[0]).toEqual({ value: '', label: 'Each one\'s own' });
    expect(values(pi)).toContain('max');
    expect(values(pi).at(-1)).toBe('1000000');
  });

  it('names the real tier sizes, and offers only Default on a model known to have no long tier', () => {
    const sizes = { default: 200_000, long_context: 936_000 };
    expect(contextChoiceOptions({ copilot: true, sizes, current: 'default', emptyLabel: null }))
      .toEqual([{ value: 'default', label: 'Default · 200k' }, { value: 'long_context', label: 'Long · 936k' }]);
    expect(contextChoiceOptions({ copilot: true, sizes: {}, current: 'default', emptyLabel: null }))
      .toEqual([{ value: 'default', label: 'Default' }]);
    expect(contextChoiceOptions({ copilot: true, sizes: {}, current: 'long_context', emptyLabel: null }).map((item) => item.value))
      .toEqual(['default', 'long_context']);
  });

  it('leaves out a cap the model cannot take', () => {
    expect(contextFitting({ contextLimit: 128_000 }, 64_000)).toEqual({});
    expect(contextFitting({ contextLimit: 64_000 }, 128_000)).toEqual({ contextLimit: 64_000 });
    expect(contextFitting({ contextLimit: null }, 64_000)).toEqual({ contextLimit: null });
    expect(contextFitting({ contextLimit: 128_000 }, undefined)).toEqual({ contextLimit: 128_000 });
    expect(contextFitting({ contextTier: 'long_context' }, 64_000)).toEqual({ contextTier: 'long_context' });
  });
});
describe('stage context select', () => {
  it('maps a choice to a select value and back for each backend', () => {
    expect(contextSelectValue({ contextTier: 'long_context' }, true)).toBe('long_context');
    expect(contextSelectValue({ contextLimit: null }, false)).toBe('max');
    expect(contextSelectValue({ contextLimit: 128000 }, false)).toBe('128000');
    expect(contextSelectValue({}, false)).toBe('');
    expect(contextSelectFields('long_context', true)).toEqual({ contextTier: 'long_context' });
    expect(contextSelectFields('max', false)).toEqual({ contextLimit: null });
    expect(contextSelectFields('128000', false)).toEqual({ contextLimit: 128000 });
    expect(contextSelectFields('', true)).toEqual({});
  });
});
