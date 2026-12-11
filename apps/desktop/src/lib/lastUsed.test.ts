import { describe, expect, it } from 'vitest';
import { resolveModel, resolveThinking } from './lastUsed';

const catalog = [
  { provider: 'openrouter', id: 'anthropic/claude-sonnet-5.5' },
  { provider: 'openrouter', id: 'openai/gpt-5' },
  { provider: 'openrouter', id: 'google/gemini-3' },
];
const settings = { defaultModel: null, lastUsed: { openrouter: { model: 'openrouter/openai/gpt-5', thinking: 'low' } } };

describe('resolveModel', () => {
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
