import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope, TimelineItem } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

/**
 * Settings changed during a session. The thread keeps exactly one trace: the deliberate Apply now that stopped a
 * running turn to put picks in force. A pick made while a turn runs waits (marked on the pickers, listed in the
 * session summary as pending); a pick made while the session is idle simply takes effect. Neither says anything
 * about the work, so neither writes a line into the transcript.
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
  let cancelled = false;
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
      cancelled = false;
      // A cancelled turn settles as cancelled, as the real CLI does when its wire turn is stopped.
      return new Promise((resolve) => { release = () => resolve({ stopReason: cancelled ? 'cancelled' : 'end_turn' }); });
    },
    cancel: () => { cancelled = true; release?.(); },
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
  .filter((item): item is Extract<TimelineItem, { kind: 'config' }> => item.kind === 'config')
  .map((item) => ({ changes: item.changes, reason: item.reason }));

const changes = (appended: TimelineItem[]) => traces(appended).map((trace) => trace.changes);

describe('a setting picked with no turn running', () => {
  it('takes effect and writes nothing into the thread', async () => {
    const { host, scope, appended } = await harness();
    const created = await host.create({ scope, title: 'idle', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    const configured = await host.configure(created.record.id, { mode: 'autopilot', skills: ['ui-check'], approvals: 'all' });
    expect(configured.mode).toBe('autopilot');
    expect(configured.approvals).toBe('all');
    expect(configured.skills).toEqual(['ui-check']);
    expect(changes(appended)).toEqual([]);
    await host.dispose();
  }, 60_000);

  it('says nothing for an effort that is in force at once, or for a call that changed nothing', async () => {
    const { host, scope, appended, efforts } = await harness();
    const created = await host.create({ scope, title: 'effort', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    const configured = await host.configure(created.record.id, { thinking: 'max' });
    expect(configured.thinking).toBe('max');
    expect(efforts).toEqual(['max']);
    // The defaults the session was created with: a call that changes nothing has nothing to record either.
    await host.configure(created.record.id, { mode: 'normal', skills: [] });
    expect(changes(appended)).toEqual([]);
    await host.dispose();
  }, 60_000);
});

describe('a setting picked while a turn runs', () => {
  it('waits as pending, and still writes nothing into the thread', async () => {
    const { host, scope, appended } = await harness();
    const created = await host.create({ scope, title: 'pending', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.message(created.record.id, 'Work on it.');
    expect(host.summary(host.record(created.record.id)!).state).toBe('running');
    const picked = await host.configure(created.record.id, { mode: 'autopilot', skills: ['ui-check'] });
    expect(picked.pendingConfig).toEqual(['mode', 'skills']);
    expect(picked.pendingSince).toBeTruthy();
    expect(picked.mode).toBe('autopilot');
    expect(changes(appended)).toEqual([]);

    // The turn ends and the next prompt puts both in force; the picks are no longer pending, and nothing was traced.
    await host.abort(created.record.id);
    expect(host.summary(host.record(created.record.id)!).pendingConfig).toEqual(['mode', 'skills']);
    await host.message(created.record.id, 'Go on.');
    const after = host.summary(host.record(created.record.id)!);
    expect(after.pendingConfig).toBeUndefined();
    expect(after.pendingSince).toBeUndefined();
    expect(after.mode).toBe('autopilot');
    expect(changes(appended)).toEqual([]);
    await host.dispose();
  }, 60_000);

  it('keeps an effort picked mid-turn out of both the thread and the pending list', async () => {
    const { host, scope, appended, efforts } = await harness();
    const created = await host.create({ scope, title: 'mid-turn effort', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.message(created.record.id, 'Work.');
    // Effort goes to the open session at once; the mode is read when the next prompt composes.
    const picked = await host.configure(created.record.id, { thinking: 'max', mode: 'autopilot' });
    expect(efforts).toEqual(['max']);
    expect(picked.thinking).toBe('max');
    expect(picked.pendingConfig).toEqual(['mode']);
    expect(changes(appended)).toEqual([]);
    await host.dispose();
  }, 60_000);
});

describe('a persona picked during a chat', () => {
  const settled = async (host: Awaited<ReturnType<typeof harness>>['host'], id: string) => {
    for (let attempt = 0; attempt < 100 && host.summary(host.record(id)!).state !== 'idle'; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  };

  it('reaches the CLI with the next prompt, once, as instructions that replace the earlier ones', async () => {
    const { host, scope, prompts, release } = await harness();
    const created = await host.create({ scope, title: 'persona', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    const id = created.record.id;
    await host.message(id, 'One.');
    release();
    await settled(host, id);

    expect((await host.configure(id, { presetId: 'code-reviewer' })).presetId).toBe('code-reviewer');
    await host.message(id, 'Two.');
    expect(prompts[1]).toContain('changed this session\'s persona to "Code reviewer"');
    expect(prompts[1]).toContain('You are a senior code reviewer');
    release();
    await settled(host, id);
    await host.message(id, 'Three.');
    expect(prompts[2]).not.toContain('senior code reviewer');
    await host.dispose();
  }, 60_000);

  it('still reaches the CLI when the app restarts before the next prompt', async () => {
    const first = await harness();
    const created = await first.host.create({ scope: first.scope, title: 'persona restart', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    const id = created.record.id;
    await first.host.message(id, 'One.');
    first.release();
    await settled(first.host, id);
    await first.host.configure(id, { presetId: 'code-reviewer' });
    await first.host.dispose();

    // The next start opens the session on the new persona at once: only the saved record knows the CLI never heard it.
    const second = await harness();
    await second.host.message(id, 'Two.');
    expect(second.prompts[0]).toContain('changed this session\'s persona to "Code reviewer"');
    await second.host.dispose();
  }, 60_000);

  it('waits for the next prompt when a turn is running, and says nothing when it is put back', async () => {
    const { host, scope, prompts, release } = await harness();
    const created = await host.create({ scope, title: 'persona back', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    const id = created.record.id;
    await host.message(id, 'One.');
    expect((await host.configure(id, { presetId: 'explorer' })).pendingConfig).toEqual(['preset']);
    expect((await host.configure(id, { presetId: 'default' })).pendingConfig).toBeUndefined();
    release();
    await settled(host, id);
    await host.message(id, 'Two.');
    expect(prompts[1]).not.toContain('harness_instructions');
    await host.dispose();
  }, 60_000);

  it('is simply the persona it starts with before the first prompt', async () => {
    const { host, scope, prompts } = await harness();
    const created = await host.create({ scope, title: 'persona first', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    await host.configure(created.record.id, { presetId: 'code-reviewer' });
    await host.message(created.record.id, 'One.');
    expect(prompts[0]).toContain('You are a senior code reviewer');
    expect(prompts[0]).not.toContain('changed this session\'s persona');
    await host.dispose();
  }, 60_000);
});

describe('Apply now', () => {
  it('is the one setting change the thread keeps, marked as the deliberate stop it made', async () => {
    const { host, scope, appended, prompts } = await harness();
    const created = await host.create({ scope, title: 'apply', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.message(created.record.id, 'Long job.');
    await host.configure(created.record.id, { mode: 'autopilot' });
    expect(host.summary(host.record(created.record.id)!).pendingConfig).toEqual(['mode']);

    const applied = await host.configure(created.record.id, { applyNow: true });
    expect(applied.pendingConfig).toBeUndefined();
    expect(applied.mode).toBe('autopilot');
    expect(applied.state).toBe('running');
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('Long job.');
    // One trace for the whole apply, and it says why it is there.
    expect(traces(appended)).toEqual([{
      changes: [{ field: 'mode', from: 'normal', to: 'autopilot', applied: true }],
      reason: 'apply-now',
    }]);
    await host.dispose();
  }, 60_000);

  it('applies a context size the same way, with the same single trace', async () => {
    const { host, scope, appended, tiers, prompts } = await harness();
    const created = await host.create({ scope, title: 'context', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    await host.message(created.record.id, 'Work.');
    const picked = await host.configure(created.record.id, { contextTier: 'long_context' });
    expect(picked.pendingConfig).toEqual(['context']);
    expect(picked.contextTier).toBe('long_context');
    expect(tiers).toEqual([]);
    expect(changes(appended)).toEqual([]);

    await host.configure(created.record.id, { applyNow: true });
    const after = host.summary(host.record(created.record.id)!);
    expect(after.pendingConfig).toBeUndefined();
    expect(tiers).toEqual(['long_context']);
    // The stopped turn was picked up again, and the one trace says the size is in force.
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('Continue the same task from where it stopped');
    expect(traces(appended)).toEqual([{
      changes: [{ field: 'context', from: 'model maximum', to: 'long_context', applied: true }],
      reason: 'apply-now',
    }]);
    await host.dispose();
  }, 60_000);

  it('is a plain configure when the session is idle, with nothing to stop or resume', async () => {
    const { host, scope, appended, prompts } = await harness();
    const created = await host.create({ scope, title: 'idle', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });

    const applied = await host.configure(created.record.id, { mode: 'autopilot', applyNow: true });
    expect(applied.mode).toBe('autopilot');
    expect(applied.pendingConfig).toBeUndefined();
    expect(prompts).toEqual([]);
    expect(changes(appended)).toEqual([]);
    await host.dispose();
  }, 60_000);
});

describe('a stop', () => {
  it('says who stopped the turn: a Stop is the user\'s, Apply now\'s stop is the app\'s own', async () => {
    const { host, scope, release } = await harness();
    const created = await host.create({ scope, title: 'stop', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    const summary = () => host.summary(host.record(created.record.id)!);

    // Apply now stops the turn to put the picks in force; the stop is marked as the app's own doing.
    await host.message(created.record.id, 'Work.');
    await host.abort(created.record.id, 'apply-now');
    expect(summary()).toMatchObject({ state: 'interrupted', stoppedBy: 'apply-now' });

    // The user's Stop is unmistakably theirs.
    await host.message(created.record.id, 'Work again.');
    await host.abort(created.record.id);
    expect(summary()).toMatchObject({ state: 'interrupted', stoppedBy: 'user' });

    // And a turn that runs to its end carries no stop at all, so nothing is drawn as interrupted.
    await host.message(created.record.id, 'Work a last time.');
    release();
    for (let attempt = 0; attempt < 100 && summary().state !== 'idle'; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(summary()).toMatchObject({ state: 'idle' });
    expect(summary().stoppedBy).toBeUndefined();
    await host.dispose();
  }, 60_000);
});
