import { describe, expect, it } from 'vitest';
import { contextOfSetting } from '../src/context-setting.js';

describe('contextOfSetting', () => {
  it('gives Copilot the tier and PI the token cap, never the other kind', () => {
    const both = { contextTier: 'long_context' as const, contextLimit: 64_000 };
    expect(contextOfSetting(both, 'copilot')).toEqual({ contextTier: 'long_context' });
    expect(contextOfSetting(both, 'openrouter')).toEqual({ contextLimit: 64_000 });
  });

  it('keeps null as the model maximum on PI', () => {
    expect(contextOfSetting({ contextLimit: null }, 'openrouter')).toEqual({ contextLimit: null });
  });

  it('treats a missing, empty or unusable choice as none', () => {
    expect(contextOfSetting(undefined, 'copilot')).toEqual({});
    expect(contextOfSetting({}, 'openrouter')).toEqual({});
    expect(contextOfSetting({ contextTier: 'huge' as never }, 'copilot')).toEqual({});
    expect(contextOfSetting({ contextLimit: -5 }, 'openrouter')).toEqual({});
    expect(contextOfSetting({ contextLimit: 1.5 }, 'openrouter')).toEqual({});
    expect(contextOfSetting({ contextLimit: '64000' as never }, 'openrouter')).toEqual({});
  });
});
