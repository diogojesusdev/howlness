import { describe, expect, it } from 'vitest';
import { resolveContext, resolveModel, resolveThinking } from './lastUsed';

const catalog = [
  { provider: 'openrouter', id: 'anthropic/claude-sonnet-5.5' },
  { provider: 'openrouter', id: 'openai/gpt-5' },
  { provider: 'openrouter', id: 'google/gemini-3' },
];
const settings = { defaultModel: null, lastUsed: { openrouter: { model: 'openrouter/openai/gpt-5', thinking: 'low' } } };

describe('resolveModel', () => {
  it('prefers Copilot Fusion, retaining explicit choices and migrating Auto ahead of other defaults', () => {
    const catalog = [{ provider: 'copilot', id: 'claude-sonnet-5.5' }, { provider: 'copilot', id: 'fusion' }];
    const input = { backend: 'copilot' as const, catalog };
    expect(resolveModel(input)).toBe('copilot/fusion');
    expect(resolveModel({ ...input, explicit: 'copilot/claude-sonnet-5.5' })).toBe('copilot/claude-sonnet-5.5');
    expect(resolveModel({ ...input, explicit: 'copilot/auto', session: 'copilot/claude-sonnet-5.5' })).toBe('copilot/fusion');
  });
  it('prefers an explicit pick over everything', () => {
    expect(resolveModel({ explicit: 'openrouter/google/gemini-3', session: 'openrouter/openai/gpt-5', settings, backend: 'openrouter', catalog })).toBe('openrouter/google/gemini-3');
  });
  it('keeps a continuing session on its own model', () => {
    expect(resolveModel({ session: 'openrouter/google/gemini-3', settings, backend: 'openrouter', catalog })).toBe('openrouter/google/gemini-3');
  });
  it('uses the last used model when nothing was chosen', () => {
    expect(resolveModel({ settings, backend: 'openrouter', catalog })).toBe('openrouter/openai/gpt-5');
  });
  it('lets an explicit Settings choice win over the last used model', () => {
    expect(resolveModel({ settings: { ...settings, defaultModel: 'openrouter/google/gemini-3' }, backend: 'openrouter', catalog })).toBe('openrouter/google/gemini-3');
  });
  it('falls back to the built-in preference on first run', () => {
    expect(resolveModel({ settings: { defaultModel: null }, backend: 'openrouter', catalog })).toBe('openrouter/anthropic/claude-sonnet-5.5');
  });
  it('then to the first listed model, and to null for an empty catalog', () => {
    expect(resolveModel({ backend: 'openrouter', catalog: [catalog[1], catalog[2]] })).toBe('openrouter/openai/gpt-5');
    expect(resolveModel({ backend: 'openrouter', catalog: [] })).toBeNull();
  });
  it('skips a remembered model that left the catalog', () => {
    const gone = { defaultModel: 'openrouter/old/retired', lastUsed: { openrouter: { model: 'openrouter/old/also-gone', thinking: null } } };
    expect(resolveModel({ settings: gone, backend: 'openrouter', catalog })).toBe('openrouter/anthropic/claude-sonnet-5.5');
  });
  it('keeps backends apart', () => {
    const copilot = [{ provider: 'copilot', id: 'gpt-5' }, { provider: 'copilot', id: 'claude-sonnet-5-5' }];
    expect(resolveModel({ settings, backend: 'copilot', catalog: copilot })).toBe('copilot/claude-sonnet-5-5');
    const both = { ...settings, lastUsed: { ...settings.lastUsed, copilot: { model: 'copilot/gpt-5', thinking: 'high' } } };
    expect(resolveModel({ settings: both, backend: 'copilot', catalog: copilot })).toBe('copilot/gpt-5');
  });
  it('uses the Settings pick of the backend, and a legacy global pick only when it belongs to it', () => {
    const perBackend = {
      defaultModel: null,
      lastUsed: {},
      defaults: {
        openrouter: { model: 'openrouter/google/gemini-3' },
        copilot: { model: 'copilot/gpt-5' },
      },
    };
    const copilot = [{ provider: 'copilot', id: 'gpt-5' }, { provider: 'copilot', id: 'claude-sonnet-5-5' }];
    expect(resolveModel({ settings: perBackend, backend: 'openrouter', catalog })).toBe('openrouter/google/gemini-3');
    expect(resolveModel({ settings: perBackend, backend: 'copilot', catalog: copilot })).toBe('copilot/gpt-5');
    // A legacy global OpenRouter pick never shows up as a Copilot choice.
    expect(resolveModel({ settings: { defaultModel: 'openrouter/google/gemini-3', lastUsed: {} }, backend: 'copilot', catalog: copilot })).toBe('copilot/claude-sonnet-5-5');
  });
});

describe('resolveThinking', () => {
  it('orders explicit, session, last used, settings', () => {
    const s = { defaultThinking: 'medium', lastUsed: { openrouter: { model: null, thinking: 'low' } } };
    expect(resolveThinking({ explicit: 'max', session: 'off', settings: s, backend: 'openrouter' })).toBe('max');
    expect(resolveThinking({ session: 'off', settings: s, backend: 'openrouter' })).toBe('off');
    expect(resolveThinking({ settings: s, backend: 'openrouter' })).toBe('low');
    expect(resolveThinking({ settings: s, backend: 'copilot' })).toBe('medium');
    expect(resolveThinking({ backend: 'copilot' })).toBe('high');
  });
});

describe('resolveContext', () => {
  const remembered = { lastUsed: { openrouter: { model: 'openrouter/openai/gpt-5', thinking: 'low', contextLimit: 64_000 } } };

  it('keeps a continuing session on its own context size', () => {
    expect(resolveContext({ session: { contextLimit: 32_000, contextTier: null }, settings: remembered, backend: 'openrouter', contextWindow: 200_000 }))
      .toEqual({ contextLimit: 32_000, contextTier: null });
  });
  it('starts on the token cap last used on this backend', () => {
    expect(resolveContext({ settings: remembered, backend: 'openrouter', contextWindow: 200_000 }).contextLimit).toBe(64_000);
  });
  it('drops a remembered cap the model cannot take', () => {
    expect(resolveContext({ settings: remembered, backend: 'openrouter', contextWindow: 32_000 }).contextLimit).toBeNull();
  });
  it('keeps the cap while the window is unknown', () => {
    expect(resolveContext({ settings: remembered, backend: 'openrouter' }).contextLimit).toBe(64_000);
  });
  it('falls back to the model maximum on first run', () => {
    expect(resolveContext({ backend: 'openrouter', contextWindow: 200_000 })).toEqual({ contextLimit: null, contextTier: null });
  });
  it('uses the Copilot tier of its own backend, never a token cap', () => {
    const both = { lastUsed: { ...remembered.lastUsed, copilot: { model: 'copilot/gpt-5', thinking: null, contextLimit: null, contextTier: 'long_context' as const } } };
    expect(resolveContext({ settings: both, backend: 'copilot' })).toEqual({ contextLimit: null, contextTier: 'long_context' });
    expect(resolveContext({ settings: remembered, backend: 'copilot' })).toEqual({ contextLimit: null, contextTier: null });
  });
  it('starts on the context size chosen in Settings, ahead of the last used one', () => {
    expect(resolveContext({ settings: { ...remembered, defaultContext: { contextLimit: 32_000 } }, backend: 'openrouter', contextWindow: 200_000 }).contextLimit).toBe(32_000);
    // "Model max" is a choice, not an absence.
    expect(resolveContext({ settings: { ...remembered, defaultContext: { contextLimit: null } }, backend: 'openrouter', contextWindow: 200_000 }).contextLimit).toBeNull();
    // A cap the model cannot take is dropped, as for the remembered one.
    expect(resolveContext({ settings: { ...remembered, defaultContext: { contextLimit: 128_000 } }, backend: 'openrouter', contextWindow: 64_000 }).contextLimit).toBeNull();
    expect(resolveContext({ settings: { ...remembered, defaultContext: { contextTier: 'long_context' } }, backend: 'copilot' }))
      .toEqual({ contextLimit: null, contextTier: 'long_context' });
    // An empty choice leaves the last used one.
    expect(resolveContext({ settings: { ...remembered, defaultContext: {} }, backend: 'openrouter', contextWindow: 200_000 }).contextLimit).toBe(64_000);
  });
  it('uses the context pick of its own backend, never the other kind or another backend\'s pick', () => {
    const settings = {
      lastUsed: {},
      defaults: {
        openrouter: { context: { contextLimit: 32_000 } },
        copilot: { context: { contextTier: 'long_context' as const } },
      },
    };
    expect(resolveContext({ settings, backend: 'openrouter', contextWindow: 200_000 })).toEqual({ contextLimit: 32_000, contextTier: null });
    expect(resolveContext({ settings, backend: 'copilot' })).toEqual({ contextLimit: null, contextTier: 'long_context' });
    expect(resolveContext({ settings, backend: 'deepseek', contextWindow: 200_000 })).toEqual({ contextLimit: null, contextTier: null });
  });
});
