import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

/**
 * Which model a turn runs on when the user swaps models. `now` applies the pick to the
 * running turn, `defer` leaves that turn alone and applies the pick before the next
 * prompt, and a model the backend refuses must never be recorded as the live one.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('model-timing-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const MODELS = [
  { provider: 'copilot', id: 'model-a', name: 'A', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null },
  { provider: 'copilot', id: 'model-b', name: 'B', contextWindow: 2000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null },
];

/** A SessionHost on the Copilot backend with a fake CLI session that records what it is told. */
async function harness() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: 'scope_models', kind: 'folder', label: 'models', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const selected: string[] = [];
  const closed: string[] = [];
  const appended: unknown[] = [];
  const fakeSession = {
    id: 'copilot-session-1',
    currentModelId: () => selected.at(-1) ?? 'model-a',
    catalog: () => ({ models: MODELS, currentModelId: 'model-a' }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    setModel: async (model: string) => {
      if (closed.includes(model)) throw new Error(`unknown model ${model}`);
      selected.push(model);
    },
    prompt: async () => ({ stopReason: 'end_turn' }),
    cancel: () => undefined,
    whenIdle: async () => undefined,
    close: () => undefined,
    dispose: () => undefined,
  };
  const host = new SessionHost({
    hub: new EventHub(),
    timeline: { append: (_id: string, item: unknown) => void appended.push(item), list: () => [], replace: () => undefined, read: () => [], remove: () => undefined } as never,
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: {} as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      findModel: (reference: string | null | undefined) => MODELS.find((model) => model.id === String(reference).replace('copilot/', '')) ?? null,
      defaultModelReference: () => 'copilot/model-a',
      reopenSession: async () => fakeSession,
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  return { host, scope, selected, closed, appended };
}

describe('the trace of a setting change', () => {
  const traces = (appended: unknown[]) => appended.filter((item) => (item as { kind?: string }).kind === 'config').map((item) => (item as { changes: unknown[] }).changes);

  it('records a model change that applies at once, and one that waits for the next prompt', async () => {
    const { host, scope, appended } = await harness();
    const created = await host.create({ scope, title: 'trace', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.configure(created.record.id, { model: 'copilot/model-b' });
    expect(traces(appended)).toEqual([[{ field: 'model', from: 'copilot/model-a', to: 'copilot/model-b', applied: true }]]);

    await host.configure(created.record.id, { model: 'copilot/model-a', modelTiming: 'defer' });
    expect(traces(appended).at(-1)).toEqual([{ field: 'model', from: 'copilot/model-b', to: 'copilot/model-a', applied: false }]);

    // The next prompt applies it, and the thread says so.
    await host.message(created.record.id, 'Go on.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(traces(appended).at(-1)).toEqual([{ field: 'model', from: 'copilot/model-b', to: 'copilot/model-a', applied: true }]);
    await host.dispose();
  }, 60_000);

  it('records nothing when the pick is the value the session already has', async () => {
    const { host, scope, appended } = await harness();
    const created = await host.create({ scope, title: 'same', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    await host.configure(created.record.id, { model: 'copilot/model-a' });
    expect(traces(appended)).toEqual([]);
    await host.dispose();
  }, 60_000);
});

describe('model timing', () => {
  it('applies a deferred model to the next prompt, not to the turn it was picked in', async () => {
    const { host, scope, selected } = await harness();
    const created = await host.create({ scope, title: 'deferred', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    // Opening the session is the first model the fake CLI is given.
    expect(selected).toEqual([]);
    expect(created.summary.model).toBe('copilot/model-a');

    const deferred = await host.configure(created.record.id, { model: 'copilot/model-b', modelTiming: 'defer' });
    expect(deferred.model).toBe('copilot/model-a');
    expect(deferred.pendingModel).toBe('copilot/model-b');
    // Deferring must not touch the CLI at all: the running turn keeps its model.
    expect(selected).toEqual([]);

    await host.message(created.record.id, 'Next step.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(selected).toEqual(['model-b']);
    const after = host.summary(host.record(created.record.id)!);
    expect(after.model).toBe('copilot/model-b');
    expect('pendingModel' in after).toBe(false);
    await host.dispose();
  }, 60_000);

  it('applies a pick to the live session straight away by default', async () => {
    const { host, scope, selected } = await harness();
    const created = await host.create({ scope, title: 'immediate', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    const applied = await host.configure(created.record.id, { model: 'copilot/model-b' });
    expect(applied.model).toBe('copilot/model-b');
    expect('pendingModel' in applied).toBe(false);
    expect(selected).toEqual(['model-b']);
    await host.dispose();
  }, 60_000);

  it('leaves the recorded model alone when the CLI refuses the switch', async () => {
    const { host, scope, closed } = await harness();
    const created = await host.create({ scope, title: 'refused', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    closed.push('model-b');
    await expect(host.configure(created.record.id, { model: 'copilot/model-b' })).rejects.toThrow(/could not select that model/);
    expect(host.record(created.record.id)?.model).toBe('copilot/model-a');
    expect(host.record(created.record.id)?.pendingModel).toBeNull();
    await host.dispose();
  }, 60_000);

  it('a refused switch does not leave a deferred model behind either', async () => {
    const { host, scope } = await harness();
    const created = await host.create({ scope, title: 'cleared', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.configure(created.record.id, { model: 'copilot/model-b', modelTiming: 'defer' });
    expect(host.record(created.record.id)?.pendingModel).toBe('copilot/model-b');
    // Clearing the pick (a new session, or the user going back to automatic) drops it.
    await host.configure(created.record.id, { model: null });
    expect(host.record(created.record.id)?.pendingModel).toBeNull();
    await host.dispose();
  }, 60_000);
});
