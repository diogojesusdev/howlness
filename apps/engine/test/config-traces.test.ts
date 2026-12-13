import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope, TimelineItem } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

/**
 * Settings changed during a session: the thread keeps a trace of each one, and a pick made
 * while a turn is running is recorded as pending until the next prompt (or Apply now, which
 * stops the turn, puts it in force and lets the work continue).
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('config-traces-');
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

/** A SessionHost on the Copilot backend whose fake CLI holds a turn open until it is released. */
async function harness() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: 'scope_config', kind: 'folder', label: 'config', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const items: TimelineItem[] = [];
  const appended: TimelineItem[] = [];
  const prompts: string[] = [];
  const tiers: string[] = [];
  const efforts: string[] = [];
  let release: (() => void) | null = null;
  const fakeSession = {
    id: 'copilot-session-1',
    currentModelId: () => 'model-a',
    catalog: () => ({ models: MODELS, currentModelId: 'model-a' }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    setModel: async () => undefined,
    setContextTier: async (tier: string) => void tiers.push(tier),
    setEffort: async (effort: string) => void efforts.push(effort),
    prompt: (text: string) => {
      prompts.push(text);
      return new Promise((resolve) => { release = () => resolve({ stopReason: 'end_turn' }); });
    },
    cancel: () => release?.(),
    whenIdle: async () => undefined,
    close: () => undefined,
    dispose: () => undefined,
  };
  const timeline = {
    append: (_id: string, item: TimelineItem) => { items.push(item); appended.push(item); },
    list: () => items,
    replace: (_id: string, item: TimelineItem) => {
      const index = items.findIndex((current) => current.id === item.id);
      if (index >= 0) items[index] = item;
    },
    read: () => items,
    remove: () => undefined,
    removeItem: () => false,
  };
  const host = new SessionHost({
    hub: new EventHub(),
    timeline: timeline as never,
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: {} as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => MODELS,
      findModel: (reference: string | null | undefined) => MODELS.find((model) => model.id === String(reference).replace('copilot/', '')) ?? null,
      defaultModelReference: () => 'copilot/model-a',
      reopenSession: async () => fakeSession,
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  return { host, scope, appended, prompts, tiers, efforts, release: () => release?.() };
}

const traces = (appended: TimelineItem[]) => appended
  .filter((item) => item.kind === 'config')
  .map((item) => (item.kind === 'config' ? item.changes : []));

describe('the trace of a setting change', () => {
  it('records one item per call, with every field the call changed', async () => {
    const { host, scope, appended } = await harness();
    const created = await host.create({ scope, title: 'trace', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.configure(created.record.id, { mode: 'autopilot', skills: ['ui-check'], approvals: 'all' });
    expect(traces(appended)).toEqual([[
      { field: 'mode', from: 'normal', to: 'autopilot', applied: true },
      { field: 'approvals', from: 'settings', to: 'all', applied: true },
      { field: 'skills', from: null, to: 'ui-check', applied: true },
    ]]);
    await host.dispose();
  }, 60_000);

  it('records nothing when the call changes nothing the session did not already have', async () => {
    const { host, scope, appended } = await harness();
    const created = await host.create({ scope, title: 'same', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    // The defaults the session was created with, and a skills list equal to the one it has.
    await host.configure(created.record.id, { mode: 'normal', skills: [] });
    expect(traces(appended)).toEqual([]);
    await host.dispose();
  }, 60_000);

  it('records an effort change as applied now, because effort reaches the running session', async () => {
    const { host, scope, appended } = await harness();
    const created = await host.create({ scope, title: 'effort', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.configure(created.record.id, { thinking: 'max' });
    expect(traces(appended)).toEqual([[{ field: 'effort', from: 'medium', to: 'max', applied: true }]]);
    await host.dispose();
  }, 60_000);
});

describe('settings picked during a running turn', () => {
  it('waits for the next prompt, then puts the pick in force there', async () => {
    const { host, scope, appended } = await harness();
    const created = await host.create({ scope, title: 'pending', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.message(created.record.id, 'Work on it.');
    expect(host.summary(host.record(created.record.id)!).state).toBe('running');
    const picked = await host.configure(created.record.id, { mode: 'autopilot', skills: ['ui-check'] });
    expect(picked.pendingConfig).toEqual(['mode', 'skills']);
    expect(picked.pendingSince).toBeTruthy();
    expect(picked.mode).toBe('autopilot');
    expect(traces(appended).at(-1)).toEqual([
      { field: 'mode', from: 'normal', to: 'autopilot', applied: false },
      { field: 'skills', from: null, to: 'ui-check', applied: false },
    ]);

    // The turn ends and the next prompt puts both in force, saying so in the thread.
    await host.abort(created.record.id);
    expect(host.summary(host.record(created.record.id)!).pendingConfig).toEqual(['mode', 'skills']);
    await host.message(created.record.id, 'Go on.');
    const after = host.summary(host.record(created.record.id)!);
    expect(after.pendingConfig).toBeUndefined();
    expect(after.pendingSince).toBeUndefined();
    expect(traces(appended).at(-1)).toEqual([
      { field: 'mode', from: 'normal', to: 'autopilot', applied: true },
      { field: 'skills', from: null, to: 'ui-check', applied: true },
    ]);
    await host.dispose();
  }, 60_000);

  it('records a context size as pending while a turn runs, and applies it with Apply now', async () => {
    const { host, scope, appended, tiers, prompts } = await harness();
    const created = await host.create({ scope, title: 'context', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.message(created.record.id, 'Work.');
    const picked = await host.configure(created.record.id, { contextTier: 'long_context' });
    expect(picked.pendingConfig).toEqual(['context']);
    expect(picked.contextTier).toBe('long_context');
    expect(tiers).toEqual([]);
    expect(traces(appended).at(-1)).toEqual([{ field: 'context', from: 'model maximum', to: 'long_context', applied: false }]);

    await host.configure(created.record.id, { applyNow: true });
    const after = host.summary(host.record(created.record.id)!);
    expect(after.pendingConfig).toBeUndefined();
    expect(tiers).toEqual(['long_context']);
    // The stopped turn was picked up again, and the trace says the size is in force.
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('Continue the same task from where it stopped');
    expect(traces(appended).at(-1)).toEqual([{ field: 'context', from: 'model maximum', to: 'long_context', applied: true }]);
    await host.dispose();
  }, 60_000);

  it('records an effort picked mid-turn as applied now, and only the fields that really wait as pending', async () => {
    const { host, scope, appended, efforts } = await harness();
    const created = await host.create({ scope, title: 'mid-turn effort', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.message(created.record.id, 'Work.');
    // Effort goes to the open session at once; the mode is read when the next prompt composes.
    const picked = await host.configure(created.record.id, { thinking: 'max', mode: 'autopilot' });
    expect(efforts).toEqual(['max']);
    expect(picked.thinking).toBe('max');
    expect(picked.pendingConfig).toEqual(['mode']);
    expect(traces(appended).at(-1)).toEqual([
      { field: 'mode', from: 'normal', to: 'autopilot', applied: false },
      { field: 'effort', from: 'medium', to: 'max', applied: true },
    ]);

    // The waiting field is in force with the next prompt, and the trace says so.
    await host.abort(created.record.id);
    await host.message(created.record.id, 'Go on.');
    const after = host.summary(host.record(created.record.id)!);
    expect(after.pendingConfig).toBeUndefined();
    expect(traces(appended).filter((changes) => changes.some((change) => change.field === 'mode')).at(-1))
      .toEqual([{ field: 'mode', from: 'normal', to: 'autopilot', applied: true }]);
    await host.dispose();
  }, 60_000);
});

describe('Apply now', () => {
  it('stops the running turn, applies the pick and continues where it stopped', async () => {
    const { host, scope, appended, prompts } = await harness();
    const created = await host.create({ scope, title: 'apply', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.message(created.record.id, 'Long job.');
    await host.configure(created.record.id, { mode: 'grill' });
    expect(host.summary(host.record(created.record.id)!).pendingConfig).toEqual(['mode']);

    const applied = await host.configure(created.record.id, { applyNow: true });
    expect(applied.pendingConfig).toBeUndefined();
    expect(applied.mode).toBe('grill');
    expect(applied.state).toBe('running');
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('Long job.');
    expect(traces(appended).filter((changes) => changes.some((change) => change.field === 'mode')).at(-1))
      .toEqual([{ field: 'mode', from: 'normal', to: 'grill', applied: true }]);
    await host.dispose();
  }, 60_000);

  it('is a plain configure when the session is idle, with nothing to stop or resume', async () => {
    const { host, scope, appended, prompts } = await harness();
    const created = await host.create({ scope, title: 'idle', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    const applied = await host.configure(created.record.id, { mode: 'autopilot', applyNow: true });
    expect(applied.mode).toBe('autopilot');
    expect(applied.pendingConfig).toBeUndefined();
    expect(prompts).toEqual([]);
    expect(traces(appended)).toEqual([[{ field: 'mode', from: 'normal', to: 'autopilot', applied: true }]]);
    await host.dispose();
  }, 60_000);
});
