import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelInfo, Scope, Settings } from '@howlness/protocol';
import { allowedCatalog, allowsModel, allowedModels, coercionNote, dropDisallowedChoices, modelRef, pickAllowedModel } from '../src/model-allow.js';
import { tempDir } from './helpers/tmp.js';

const catalog = [
  { provider: 'openrouter', id: 'deepseek/deepseek-v4.1-flash-1017' },
  { provider: 'openrouter', id: 'anthropic/claude-sonnet-5.5' },
  { provider: 'openrouter', id: 'openai/gpt-5' },
];
const refs = catalog.map(modelRef);
const DS = 'openrouter/deepseek/deepseek-v4.1-flash-1017';
const SONNET = 'openrouter/anthropic/claude-sonnet-5.5';

describe('the allowed-model whitelist', () => {
  it('reads the list of one backend, cleaned, and never the other backend`s', () => {
    const settings = { allowedModels: { openrouter: ['  a/b ', '', 'a/b', 'c/d'], copilot: ['copilot/auto'] } };
    expect(allowedModels(settings, 'openrouter')).toEqual(['a/b', 'c/d']);
    expect(allowedModels(settings, 'copilot')).toEqual(['copilot/auto']);
    // Nothing saved for a backend, or no settings at all: no restriction.
    expect(allowedModels({ allowedModels: {} }, 'copilot')).toEqual([]);
    expect(allowedModels(null, 'openrouter')).toEqual([]);
  });

  it('allows every model when the list is empty, and only the listed ones otherwise', () => {
    expect(allowsModel({ allowedModels: {} }, 'openrouter', SONNET)).toBe(true);
    expect(allowsModel({ allowedModels: { openrouter: [DS] } }, 'openrouter', SONNET)).toBe(false);
    expect(allowsModel({ allowedModels: { openrouter: [DS] } }, 'openrouter', DS)).toBe(true);
    // Copilot and OpenRouter never leak into each other's list.
    expect(allowsModel({ allowedModels: { openrouter: [DS] } }, 'copilot', 'copilot/auto')).toBe(true);
    expect(allowsModel({ allowedModels: { copilot: ['copilot/auto'] } }, 'copilot', 'copilot/sonnet')).toBe(false);
    expect(allowsModel({ allowedModels: { copilot: ['copilot/auto'] } }, 'openrouter', SONNET)).toBe(true);
  });

  it('cuts the catalogue a picker offers, and leaves it whole when nothing is narrowed', () => {
    expect(allowedCatalog({ allowedModels: { openrouter: [DS] } }, 'openrouter', catalog).map(modelRef)).toEqual([DS]);
    expect(allowedCatalog({ allowedModels: {} }, 'openrouter', catalog).map(modelRef)).toEqual(refs);
    // A listed model the catalogue does not have is simply not offered.
    expect(allowedCatalog({ allowedModels: { openrouter: ['openrouter/gone/model'] } }, 'openrouter', catalog)).toEqual([]);
    // It never mutates the catalogue it was given.
    const untouched = [...catalog];
    allowedCatalog({ allowedModels: { openrouter: [DS] } }, 'openrouter', untouched);
    expect(untouched.map(modelRef)).toEqual(refs);
  });

  it('keeps a DeepSeek whitelist to the DeepSeek provider\'s references', () => {
    const deepseek = [{ provider: 'deepseek', id: 'deepseek-flash' }, { provider: 'deepseek', id: 'deepseek-v4-pro' }];
    const settings = { allowedModels: { deepseek: ['deepseek/deepseek-flash'] } };
    expect(allowedCatalog(settings, 'deepseek', deepseek).map(modelRef)).toEqual(['deepseek/deepseek-flash']);
    expect(allowsModel(settings, 'deepseek', 'deepseek/deepseek-v4-pro')).toBe(false);
    expect(allowsModel(settings, 'openrouter', SONNET)).toBe(true);
    expect(allowedCatalog({ allowedModels: {} }, 'deepseek', deepseek).map(modelRef)).toEqual([
      'deepseek/deepseek-flash',
      'deepseek/deepseek-v4-pro',
    ]);
  });

  it('picks what was asked for only when it is allowed, and coerces to the first allowed model otherwise', () => {
    const narrowed = { allowedModels: { openrouter: [DS] } };
    expect(pickAllowedModel({ settings: narrowed, backend: 'openrouter', catalog: refs, wanted: DS })).toEqual({ ref: DS, coercedFrom: null });
    expect(pickAllowedModel({ settings: narrowed, backend: 'openrouter', catalog: refs, wanted: SONNET }))
      .toEqual({ ref: DS, coercedFrom: SONNET });
    // The wanted model is not in the catalogue at all: the first allowed one that is takes over.
    expect(pickAllowedModel({ settings: { allowedModels: { openrouter: ['openrouter/gone/model', DS] } }, backend: 'openrouter', catalog: refs, wanted: SONNET }))
      .toEqual({ ref: DS, coercedFrom: SONNET });
    // Nothing allowed is available: no model at all, so the caller says why instead of using an excluded one.
    expect(pickAllowedModel({ settings: { allowedModels: { openrouter: ['openrouter/gone/model'] } }, backend: 'openrouter', catalog: refs, wanted: SONNET }))
      .toEqual({ ref: null, coercedFrom: null });
  });

  it('keeps the open behaviour: the wanted model, else the backend default, else the first in the catalogue', () => {
    const open = { allowedModels: {} };
    expect(pickAllowedModel({ settings: open, backend: 'openrouter', catalog: refs, wanted: SONNET, fallback: DS })).toEqual({ ref: SONNET, coercedFrom: null });
    expect(pickAllowedModel({ settings: open, backend: 'openrouter', catalog: refs, wanted: 'openrouter/gone/model', fallback: DS })).toEqual({ ref: DS, coercedFrom: null });
    expect(pickAllowedModel({ settings: open, backend: 'openrouter', catalog: refs, wanted: null, fallback: null })).toEqual({ ref: DS, coercedFrom: null });
    // An empty catalogue (not loaded yet) cannot check membership, but the whitelist still narrows the pick.
    expect(pickAllowedModel({ settings: { allowedModels: { openrouter: [DS] } }, backend: 'openrouter', catalog: [], wanted: SONNET })).toEqual({ ref: DS, coercedFrom: SONNET });
  });

  it('says in one line what was dropped, and nothing when nothing was', () => {
    expect(coercionNote('openrouter', { ref: DS, coercedFrom: SONNET })).toBe(`model ${SONNET} is not allowed on openrouter, so ${DS} is used instead (Settings > Setup > Agentic Backend)`);
    expect(coercionNote('copilot', { ref: 'copilot/auto', coercedFrom: null })).toBeNull();
  });

  it('drops a stored default model and a last used one that the whitelist excludes', () => {
    const settings = {
      defaultModel: SONNET,
      lastUsed: { openrouter: { model: SONNET, thinking: 'high' }, copilot: { model: 'copilot/sonnet', thinking: 'high' } },
      allowedModels: { openrouter: [DS], copilot: ['copilot/auto'] },
    } as unknown as Settings;
    expect(dropDisallowedChoices(settings)).toBe(true);
    expect(settings.defaultModel).toBeNull();
    expect(settings.lastUsed?.openrouter).toEqual({ model: null, thinking: 'high' });
    expect(settings.lastUsed?.copilot).toEqual({ model: null, thinking: 'high' });
    // A second pass finds nothing left to drop.
    expect(dropDisallowedChoices(settings)).toBe(false);
    // An open backend keeps whatever was remembered.
    const open = { defaultModel: SONNET, lastUsed: { openrouter: { model: SONNET, thinking: 'high' } }, allowedModels: {} } as unknown as Settings;
    expect(dropDisallowedChoices(open)).toBe(false);
    expect(open.defaultModel).toBe(SONNET);
  });

  it('checks the default model against its own backend\'s whitelist, not only OpenRouter\'s', () => {
    const settings = {
      defaultModel: 'deepseek/deepseek-v4-pro',
      lastUsed: { deepseek: { model: 'deepseek/deepseek-v4-pro', thinking: 'high' } },
      allowedModels: { openrouter: [DS], deepseek: ['deepseek/deepseek-flash'] },
    } as unknown as Settings;
    expect(dropDisallowedChoices(settings)).toBe(true);
    expect(settings.defaultModel).toBeNull();
    expect(settings.lastUsed?.deepseek).toEqual({ model: null, thinking: 'high' });

    // Narrowing OpenRouter does not drop a DeepSeek default model any more.
    const deepseekDefault = {
      defaultModel: 'deepseek/deepseek-flash',
      allowedModels: { openrouter: [DS], deepseek: [] },
    } as unknown as Settings;
    expect(dropDisallowedChoices(deepseekDefault)).toBe(false);
    expect(deepseekDefault.defaultModel).toBe('deepseek/deepseek-flash');
  });
});

/**
 * The engine's own paths: a session never starts or switches to a model its backend's whitelist excludes. The fake
 * Copilot host gives the catalogue two models, and the settings object can be narrowed between tests.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('model-allow-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const modelOf = (id: string): ModelInfo => ({
  provider: 'copilot', id, name: id, contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null,
});

async function rig(): Promise<{
  host: InstanceType<typeof import('../src/sessions.js').SessionHost>;
  settings: Settings;
  create: (model?: string) => Promise<{ id: string }>;
}> {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const { TimelineStore } = await import('../src/timeline.js');
  const scope: Scope = { id: `scope_allow_${Math.random().toString(36).slice(2, 8)}`, kind: 'folder', label: 'allow', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const models = [modelOf('fake-model'), modelOf('other-model')];
  const settings = {
    backend: 'copilot',
    defaultPresetId: null,
    defaultModel: null,
    defaultThinking: 'medium',
    lastUsed: {},
    allowedModels: {},
    approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] },
  } as unknown as Settings;
  let cliModel = 'fake-model';
  const fakeSession = {
    id: 'copilot-session-allow',
    currentModelId: () => cliModel,
    catalog: () => ({ models: [] }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    prompt: async () => ({ stopReason: 'end_turn' }),
    cancel: () => undefined,
    whenIdle: async () => undefined,
    close: () => undefined,
    dispose: () => undefined,
    setModel: async (id: string) => { cliModel = id; },
    setEffort: async () => undefined,
    setContextTier: async () => undefined,
  };
  const copilotModel = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null } as ModelInfo;
  const host = new SessionHost({
    hub: new EventHub(),
    timeline: new TimelineStore(),
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => settings, save: (patch: Partial<Settings>) => Object.assign(settings, patch) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => models,
      listModels: async () => models,
      findModel: (reference: string | null) => {
        const id = String(reference ?? '').replace(/^copilot\//, '');
        return models.find((model) => model.id === id) ?? null;
      },
      defaultModelReference: () => 'copilot/fake-model',
      // The CLI is told which model to open on, and reports whatever it is actually on: the record follows that.
      reopenSession: async (options: { model?: string | null; onEvent: (event: unknown) => void }) => {
        if (options.model) cliModel = options.model;
        return { ...fakeSession, prompt: async () => ({ stopReason: 'end_turn' }), onEvent: options.onEvent };
      },
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  return {
    host,
    settings,
    create: async (model?: string) => {
      const { record } = await host.create({
        scope,
        title: 'allow',
        ...(model ? { model } : {}),
        cwd: dataDir,
        backend: 'copilot',
        presetId: 'default',
        wait: true,
      });
      return { id: record.id };
    },
  };
}

const modelOfRecord = (host: InstanceType<typeof import('../src/sessions.js').SessionHost>, id: string): string | null =>
  host.records().find((record) => record.id === id)?.model ?? null;

describe('a session never starts on a model the whitelist excludes', () => {
  it('starts on the allowed model when the pick is excluded, and says nothing when it is not narrowed', async () => {
    const r = await rig();
    const created = await r.create('copilot/fake-model');
    expect(modelOfRecord(r.host, created.id)).toBe('copilot/fake-model');

    r.settings.allowedModels = { copilot: ['copilot/other-model'] };
    const coerced = await r.create('copilot/fake-model');
    expect(modelOfRecord(r.host, coerced.id)).toBe('copilot/other-model');
  }, 30_000);

  it('ignores a Settings default and a last used model the whitelist excludes', async () => {
    const r = await rig();
    r.settings.defaultModel = SONNET;
    r.settings.lastUsed = { openrouter: { model: SONNET, thinking: 'high' }, copilot: { model: 'copilot/fake-model', thinking: 'high' } };
    // The Copilot path reads lastUsed for its own backend; narrowing it leaves the first allowed model.
    r.settings.allowedModels = { copilot: ['copilot/other-model'] };
    const created = await r.create();
    expect(modelOfRecord(r.host, created.id)).toBe('copilot/other-model');
  }, 30_000);

  it('switches a session only to an allowed model: a refused pick lands on the first allowed one', async () => {
    const r = await rig();
    const created = await r.create('copilot/fake-model');
    expect(modelOfRecord(r.host, created.id)).toBe('copilot/fake-model');
    r.settings.allowedModels = { copilot: ['copilot/other-model'] };
    // The running session keeps its model until something moves it (see the picker note in Settings); a switch to a
    // model the whitelist excludes lands on the first one it allows instead of failing the pick.
    const summary = await r.host.configure(created.id, { model: 'copilot/fake-model' });
    expect(summary.model).toBe('copilot/other-model');
    expect(modelOfRecord(r.host, created.id)).toBe('copilot/other-model');
    // An allowed pick is applied as it is.
    r.settings.allowedModels = { copilot: ['copilot/fake-model', 'copilot/other-model'] };
    expect((await r.host.configure(created.id, { model: 'copilot/fake-model' })).model).toBe('copilot/fake-model');
  }, 30_000);

  it('refuses a model named for another session that the whitelist excludes, and lists the allowed ones', async () => {
    const r = await rig();
    r.settings.allowedModels = { copilot: ['copilot/other-model'] };
    expect(() => r.host.validChoices({ model: 'copilot/fake-model' }, 'copilot')).toThrow(/Settings > Setup > Agentic Backend/);
    expect(r.host.validChoices({ model: 'copilot/other-model' }, 'copilot')).toEqual({ model: 'copilot/other-model' });
  });
});
