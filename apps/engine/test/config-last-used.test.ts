import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SettingsStore } from '../src/config.js';

let root = '';
let previous: string | undefined;
beforeAll(() => {
  previous = process.env.HOWLNESS_DATA_DIR;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-lastused-'));
  process.env.HOWLNESS_DATA_DIR = root;
});
afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('settings lastUsed', () => {
  it('merges one backend into the other instead of replacing the map', () => {
    const store = new SettingsStore();
    // OpenRouter allows every model here: the allowed-model whitelist otherwise drops a remembered model it excludes.
    store.save({ allowedModels: { openrouter: [] } });
    store.save({ lastUsed: { openrouter: { model: 'openrouter/a/b', thinking: 'low' } } });
    store.save({ lastUsed: { copilot: { model: 'copilot/x', thinking: null } } });
    expect(store.get().lastUsed?.openrouter?.model).toBe('openrouter/a/b');
    expect(store.get().lastUsed?.copilot?.model).toBe('copilot/x');
    expect(new SettingsStore().get().lastUsed?.openrouter?.thinking).toBe('low');
  });

  it('keeps the context size with the model, and it survives a restart', () => {
    const store = new SettingsStore();
    store.save({ allowedModels: { openrouter: [], copilot: [] } });
    store.save({ lastUsed: { openrouter: { model: 'openrouter/a/b', thinking: 'low', contextLimit: 64_000 } } });
    store.save({ lastUsed: { copilot: { model: 'copilot/x', thinking: 'high', contextLimit: null, contextTier: 'long_context' } } });
    const reloaded = new SettingsStore().get().lastUsed;
    expect(reloaded?.openrouter?.contextLimit).toBe(64_000);
    expect(reloaded?.copilot?.contextTier).toBe('long_context');
  });
});
