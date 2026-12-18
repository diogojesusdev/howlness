import { describe, expect, it } from 'vitest';
import {
  backendDefaults,
  backendRunbookGenerator,
  modelBackend,
  scopeStageSettingsFor,
  setGlobalStageSettings,
  setScopeStageSettings,
  stageDefaultsFor,
  stageSettingsFor,
  updateBackendDefaults,
  updateBackendRunbookGenerator,
} from '@howlness/protocol';

describe('per-backend Settings picks', () => {
  it('assigns a model reference to its backend', () => {
    expect(modelBackend('copilot/claude-sonnet-5-5')).toBe('copilot');
    expect(modelBackend('deepseek/deepseek-flash')).toBe('deepseek');
    expect(modelBackend('openrouter/anthropic/claude-sonnet-5.5')).toBe('openrouter');
    expect(modelBackend(null)).toBe('openrouter');
  });

  it('keeps each backend pick to itself', () => {
    const settings = {
      defaultModel: null,
      defaultThinking: 'high',
      defaults: {
        openrouter: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'low', context: { contextLimit: 64_000 } },
        copilot: { model: 'copilot/gpt-5', thinking: 'high', context: { contextTier: 'long_context' as const } },
      },
    };
    expect(backendDefaults(settings, 'openrouter')).toEqual({
      model: 'openrouter/anthropic/claude-sonnet-5.5',
      thinking: 'low',
      context: { contextLimit: 64_000 },
    });
    expect(backendDefaults(settings, 'copilot')).toEqual({
      model: 'copilot/gpt-5',
      thinking: 'high',
      context: { contextTier: 'long_context' },
    });
    // DeepSeek has no entry and the legacy global effort (with no model) still applies to every backend.
    expect(backendDefaults(settings, 'deepseek')).toEqual({ model: null, thinking: 'high', context: null });
  });

  it('migrates an old global pick only to the backend its model belongs to', () => {
    const openrouter = {
      defaultModel: 'openrouter/anthropic/claude-sonnet-5.5',
      defaultThinking: 'low',
      defaultContext: { contextLimit: 64_000 },
    };
    expect(backendDefaults(openrouter, 'openrouter')).toEqual({
      model: 'openrouter/anthropic/claude-sonnet-5.5',
      thinking: 'low',
      context: { contextLimit: 64_000 },
    });
    expect(backendDefaults(openrouter, 'copilot')).toEqual({ model: null, thinking: null, context: null });
    expect(backendDefaults(openrouter, 'deepseek')).toEqual({ model: null, thinking: null, context: null });

    const copilot = {
      defaultModel: 'copilot/gpt-5',
      defaultThinking: 'high',
      defaultContext: { contextTier: 'long_context' as const },
    };
    expect(backendDefaults(copilot, 'copilot')).toEqual({
      model: 'copilot/gpt-5',
      thinking: 'high',
      context: { contextTier: 'long_context' },
    });
    expect(backendDefaults(copilot, 'openrouter')).toEqual({ model: null, thinking: null, context: null });

    // An old global effort and context with no model was never tied to a backend, so they still apply everywhere.
    const noModel = { defaultModel: null, defaultThinking: 'low', defaultContext: { contextLimit: 64_000 } };
    expect(backendDefaults(noModel, 'deepseek')).toEqual({ model: null, thinking: 'low', context: { contextLimit: 64_000 } });
  });

  it('drops a stored pick naming a foreign model instead of using it', () => {
    const settings = { defaults: { openrouter: { model: 'copilot/gpt-5', thinking: 'low' } } };
    expect(backendDefaults(settings, 'openrouter')).toEqual({ model: null, thinking: 'low', context: null });
    expect(backendDefaults(settings, 'copilot')).toEqual({ model: null, thinking: null, context: null });
    // The fake-mode mock provider stands in for either PI backend, but never for Copilot.
    const mock = { defaults: { deepseek: { model: 'mock/mock-alt' }, copilot: { model: 'mock/mock-alt' } } };
    expect(backendDefaults(mock, 'deepseek').model).toBe('mock/mock-alt');
    expect(backendDefaults(mock, 'copilot').model).toBeNull();
  });

  it('writes one backend without touching the other, seeding from the legacy pick on first write', () => {
    const legacy = { defaultModel: 'openrouter/anthropic/claude-sonnet-5.5', defaultThinking: 'low' };
    const first = updateBackendDefaults(legacy, 'openrouter', { thinking: 'high' });
    expect(first.openrouter).toEqual({ model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'high', context: {} });
    const both = updateBackendDefaults({ ...legacy, defaults: first }, 'copilot', { model: 'copilot/gpt-5', thinking: 'medium' });
    expect(both.openrouter).toEqual(first.openrouter);
    expect(both.copilot).toEqual({ model: 'copilot/gpt-5', thinking: 'medium', context: {} });
    // An explicit null is kept on that backend: it means "Last used model", not a fall back to the legacy pick.
    const cleared = updateBackendDefaults({ ...legacy, defaults: both }, 'openrouter', { model: null });
    expect(backendDefaults({ ...legacy, defaults: cleared }, 'openrouter').model).toBeNull();
    expect(backendDefaults({ ...legacy, defaults: cleared }, 'openrouter').thinking).toBe('high');
  });

  it('reads and writes runbook generator picks per backend', () => {
    const settings = {
      runbookGenerator: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'low', contextLimit: 64_000 },
    };
    expect(backendRunbookGenerator(settings, 'openrouter')).toEqual({
      model: 'openrouter/anthropic/claude-sonnet-5.5',
      thinking: 'low',
      context: { contextLimit: 64_000 },
    });
    expect(backendRunbookGenerator(settings, 'copilot')).toEqual({ model: null, thinking: null, context: null });
    const map = updateBackendRunbookGenerator(settings, 'copilot', {
      model: 'copilot/gpt-5',
      thinking: 'high',
      context: { contextTier: 'long_context' },
    });
    expect(map.openrouter).toBeUndefined();
    expect(map.copilot).toEqual({ model: 'copilot/gpt-5', thinking: 'high', context: { contextTier: 'long_context' } });
    // A stored foreign model is dropped, not used.
    const foreign = { runbookGenerators: { copilot: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'high' } } };
    expect(backendRunbookGenerator(foreign, 'copilot')).toEqual({ model: null, thinking: 'high', context: null });
  });

  it('keeps OpenSpec stage choices and tier defaults per backend, with legacy fallback filtered by model', () => {
    const settings = {
      openspec: {
        stageSettings: {
          Apply: { model: 'copilot/claude-sonnet-5-5', thinking: 'high' },
          Review: { thinking: 'low' },
        },
        stageDefaults: {
          strong: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'xhigh' },
          normal: { model: null, thinking: 'medium' },
        },
        stageSettingsByBackend: {
          openrouter: { Apply: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'low' } },
        },
      },
    };
    expect(stageSettingsFor(settings, 'openrouter')).toEqual({
      Apply: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'low' },
    });
    expect(stageSettingsFor(settings, 'copilot')).toEqual({
      Apply: { model: 'copilot/claude-sonnet-5-5', thinking: 'high' },
      Review: { thinking: 'low' },
    });
    expect(stageSettingsFor(settings, 'deepseek')).toEqual({ Review: { thinking: 'low' } });

    expect(stageDefaultsFor(settings, 'openrouter')).toEqual({
      strong: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'xhigh' },
      normal: { model: null, thinking: 'medium' },
    });
    expect(stageDefaultsFor(settings, 'copilot')).toEqual({
      normal: { model: null, thinking: 'medium' },
    });

    const scope = {
      reviewOverrides: [],
      checkOrder: [],
      changeRepos: {},
      agentRepos: {},
      stageSettings: {
        Apply: { model: 'copilot/claude-sonnet-5-5', thinking: 'high' },
        Review: { thinking: 'low' },
      },
    };
    expect(scopeStageSettingsFor(scope, 'copilot')).toEqual({
      Apply: { model: 'copilot/claude-sonnet-5-5', thinking: 'high' },
      Review: { thinking: 'low' },
    });
    expect(scopeStageSettingsFor(scope, 'openrouter')).toEqual({ Review: { thinking: 'low' } });
    const saved = setScopeStageSettings(scope, 'openrouter', { Apply: { model: 'openrouter/a/b' } });
    expect(scopeStageSettingsFor(saved, 'openrouter')).toEqual({ Apply: { model: 'openrouter/a/b' } });
    expect(scopeStageSettingsFor(saved, 'copilot')).toEqual({
      Apply: { model: 'copilot/claude-sonnet-5-5', thinking: 'high' },
      Review: { thinking: 'low' },
    });

    const openspec = setGlobalStageSettings(settings, 'deepseek', { Apply: { model: 'deepseek/deepseek-flash' } });
    expect(stageSettingsFor({ openspec }, 'deepseek')).toEqual({ Apply: { model: 'deepseek/deepseek-flash' } });
    expect(stageSettingsFor({ openspec }, 'openrouter')).toEqual({
      Apply: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'low' },
    });
  });
});
