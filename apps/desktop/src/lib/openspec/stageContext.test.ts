import { describe, expect, it } from 'vitest';
import { contextSelectFields, contextSelectValue } from './stageContext';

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
