import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SettingsStore } from '../src/config.js';
import { paths } from '../src/paths.js';

let root = '';
let previous: string | undefined;
beforeAll(() => {
  previous = process.env.HOWLNESS_DATA_DIR;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-settings-'));
  process.env.HOWLNESS_DATA_DIR = root;
});
afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('settings files written by older versions', () => {
  it('ignores a key the app no longer reads instead of failing on it', () => {
    // f0912bc added an app-level parallel cap and a later change removed it again; the key can still be in settings.json.
    fs.writeFileSync(paths.settings(), JSON.stringify({ defaultThinking: 'high', maxParallelSessions: 12 }));
    const store = new SettingsStore();
    expect(store.get().defaultThinking).toBe('high');
    // Saving another setting works and keeps the file usable.
    expect(store.save({ defaultThinking: 'low' }).defaultThinking).toBe('low');
    const written = JSON.parse(fs.readFileSync(paths.settings(), 'utf8')) as Record<string, unknown>;
    expect(written.defaultThinking).toBe('low');
    expect(written.maxParallelSessions).toBe(12);
  });

  it('loads the persona choices that Settings no longer has, and keeps the rest of the runbook generator', () => {
    fs.writeFileSync(paths.settings(), JSON.stringify({
      defaultPresetId: 'explorer',
      runbookGenerator: { model: 'a/b', thinking: 'low', presetId: 'explorer' },
    }));
    const store = new SettingsStore();
    expect(store.get().runbookGenerator).toMatchObject({ model: 'a/b', thinking: 'low' });
    expect(store.get().defaultContext).toBeUndefined();
    // A new choice is saved next to the old keys without touching them.
    store.save({ defaultContext: { contextLimit: null } });
    const written = JSON.parse(fs.readFileSync(paths.settings(), 'utf8')) as Record<string, unknown>;
    expect(written.defaultContext).toEqual({ contextLimit: null });
    expect(written.defaultPresetId).toBe('explorer');
  });
});

describe('the allowed-model whitelist', () => {
  it('starts an install on one cheap OpenRouter and DeepSeek model, and leaves Copilot open', () => {
    fs.writeFileSync(paths.settings(), JSON.stringify({}));
    const store = new SettingsStore();
    const { allowedModels } = store.get();
    // The mock catalogue of dev:fake and the tests is not OpenRouter's, so a whitelist would leave nothing to pick.
    expect(allowedModels).toEqual(process.env.HOWLNESS_FAKE_MODEL === '1' ? {} : {
      openrouter: ['openrouter/deepseek/deepseek-v4.1-flash-1017'],
      deepseek: ['deepseek/deepseek-flash'],
    });
    expect(allowedModels?.copilot).toBeUndefined();
  });

  it('drops a saved default model and last used model the whitelist excludes, and keeps the rest', () => {
    fs.writeFileSync(paths.settings(), JSON.stringify({
      defaultModel: 'openrouter/anthropic/claude-sonnet-5.5',
      lastUsed: { openrouter: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'high' }, copilot: { model: 'copilot/auto', thinking: 'low' } },
      allowedModels: { openrouter: ['openrouter/deepseek/deepseek-v4.1-flash-1017'], copilot: ['copilot/auto'] },
    }));
    const store = new SettingsStore();
    expect(store.get().defaultModel).toBeNull();
    expect(store.get().lastUsed?.openrouter).toEqual({ model: null, thinking: 'high' });
    expect(store.get().lastUsed?.copilot).toEqual({ model: 'copilot/auto', thinking: 'low' });
    // Saving another field writes the migrated choices, so the file agrees with what new sessions do.
    store.save({ defaultThinking: 'low' });
    const written = JSON.parse(fs.readFileSync(paths.settings(), 'utf8')) as { defaultModel: string | null; lastUsed?: { openrouter?: { model: string | null } } };
    expect(written.defaultModel).toBeNull();
    expect(written.lastUsed?.openrouter?.model).toBeNull();
  });

  it('keeps a saved default model the whitelist allows, and every choice of an open backend', () => {
    fs.writeFileSync(paths.settings(), JSON.stringify({
      defaultModel: 'openrouter/deepseek/deepseek-v4.1-flash-1017',
      allowedModels: { openrouter: ['openrouter/deepseek/deepseek-v4.1-flash-1017'] },
    }));
    expect(new SettingsStore().get().defaultModel).toBe('openrouter/deepseek/deepseek-v4.1-flash-1017');
    fs.writeFileSync(paths.settings(), JSON.stringify({ defaultModel: 'openrouter/anthropic/claude-sonnet-5.5', allowedModels: { openrouter: [] } }));
    expect(new SettingsStore().get().defaultModel).toBe('openrouter/anthropic/claude-sonnet-5.5');
  });

  it('drops a default model the whitelist a patch narrows no longer allows', () => {
    fs.writeFileSync(paths.settings(), JSON.stringify({
      defaultModel: 'openrouter/anthropic/claude-sonnet-5.5',
      lastUsed: { openrouter: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'high' } },
      // An open backend keeps the choice it was given.
      allowedModels: { openrouter: [] },
    }));
    const store = new SettingsStore();
    expect(store.get().defaultModel).toBe('openrouter/anthropic/claude-sonnet-5.5');
    // Narrowing to another model takes the saved default and the remembered one with it, so Settings does not keep
    // claiming a start model the engine coerces away from.
    store.save({ allowedModels: { openrouter: ['openrouter/deepseek/deepseek-v4.1-flash-1017'] } });
    expect(store.get().defaultModel).toBeNull();
    expect(store.get().lastUsed?.openrouter?.model).toBeNull();
    // Allowing everything again leaves a choice made afterwards alone.
    store.save({ allowedModels: { openrouter: [] }, defaultModel: 'openrouter/anthropic/claude-sonnet-5.5' });
    expect(store.get().defaultModel).toBe('openrouter/anthropic/claude-sonnet-5.5');
  });

  it('merges a whitelist patch per backend, so saving one list keeps the other', () => {
    fs.writeFileSync(paths.settings(), JSON.stringify({ allowedModels: { openrouter: ['openrouter/a/b'], copilot: ['copilot/auto'] } }));
    const store = new SettingsStore();
    store.save({ allowedModels: { openrouter: [] } });
    expect(store.get().allowedModels).toEqual({ openrouter: [], copilot: ['copilot/auto'] });
    expect(JSON.parse(fs.readFileSync(paths.settings(), 'utf8')).allowedModels).toEqual({ openrouter: [], copilot: ['copilot/auto'] });
  });

  it('keeps per-backend defaults and runbook generator picks across saves and restarts, and drops a disallowed default model', () => {
    fs.writeFileSync(paths.settings(), JSON.stringify({ allowedModels: { openrouter: ['openrouter/a/b'], copilot: ['copilot/auto'] } }));
    const store = new SettingsStore();
    store.save({
      defaults: {
        openrouter: { model: 'openrouter/a/b', thinking: 'low', context: { contextLimit: 64_000 } },
        copilot: { model: 'copilot/auto', thinking: 'high', context: { contextTier: 'long_context' } },
      },
      runbookGenerators: { copilot: { model: 'copilot/auto', thinking: 'high', context: { contextTier: 'long_context' } } },
    });
    // Saving one backend's map merges the other backend instead of replacing it.
    store.save({ defaults: { copilot: { model: 'copilot/auto', thinking: 'medium', context: { contextTier: 'default' } } } });
    const reloaded = new SettingsStore().get();
    expect(reloaded.defaults?.openrouter).toEqual({ model: 'openrouter/a/b', thinking: 'low', context: { contextLimit: 64_000 } });
    expect(reloaded.defaults?.copilot).toEqual({ model: 'copilot/auto', thinking: 'medium', context: { contextTier: 'default' } });
    expect(reloaded.runbookGenerators?.copilot).toMatchObject({ model: 'copilot/auto', thinking: 'high' });

    // Narrowing a backend's whitelist clears that backend's default model, leaving the other backend alone.
    store.save({ allowedModels: { openrouter: ['openrouter/a/b'], copilot: ['copilot/other'] } });
    expect(store.get().defaults?.copilot?.model).toBeNull();
    expect(store.get().defaults?.openrouter?.model).toBe('openrouter/a/b');
  });
});

describe('the Sessions Tracker settings map', () => {
  it('saves one backend’s tracker pick and keeps the other backend’s entry', () => {
    fs.writeFileSync(paths.settings(), '{}');
    const store = new SettingsStore();
    store.save({ sessionTracker: { openrouter: { model: 'mock/mock-alt', thinking: 'high', enabled: false } } });
    store.save({ sessionTracker: { copilot: { model: 'copilot/gpt-5' } } });
    const reloaded = new SettingsStore().get();
    expect(reloaded.sessionTracker).toEqual({
      openrouter: { model: 'mock/mock-alt', thinking: 'high', enabled: false },
      copilot: { model: 'copilot/gpt-5' },
    });
    expect(JSON.parse(fs.readFileSync(paths.settings(), 'utf8')).sessionTracker).toEqual(reloaded.sessionTracker);
  });
});
