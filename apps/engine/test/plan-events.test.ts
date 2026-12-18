import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { TimelineStore } from '../src/timeline.js';
import { tempDir } from './helpers/tmp.js';

/**
 * The plan tools and their events: a plan call that changes nothing (the same goal set again, the same todo list
 * written, a step ticked to the status it already has) sends no `plan` and no `session.updated` event, and a burst of
 * real changes inside the coalescing window is published as one summary per session at the end of it, not one per
 * call.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('plan-events-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function rig() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: `scope_plan_${Math.random().toString(36).slice(2, 8)}`, kind: 'folder', label: 'plan', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const fakeSession = {
    id: 'copilot-session-plan',
    currentModelId: () => 'fake-model',
    catalog: () => ({ models: [] }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    prompt: async () => ({ stopReason: 'end_turn' }),
    cancel: () => undefined,
    whenIdle: async () => undefined,
    close: () => undefined,
    dispose: () => undefined,
  };
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  const hub = new EventHub();
  const published = vi.spyOn(hub, 'publish');
  const host = new SessionHost({
    hub,
    timeline: new TimelineStore(),
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async () => fakeSession,
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  const created = await host.create({ scope, title: 'plan', prompt: 'Start.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
  const id = created.record.id;
  const events = () => published.mock.calls.map(([event]) => event).filter((event) => event.sessionId === id);
  const summaries = () => events().filter((event) => event.type === 'session.updated');
  const plans = () => events().filter((event) => event.type === 'plan');
  /** Lets the coalescing window close and clears what is recorded so far. */
  const settle = async () => {
    await sleep(400);
    published.mockClear();
  };
  await settle();
  return { host, id, published, summaries, plans, settle };
}

describe('plan events', () => {
  it('sends nothing when a plan call changes nothing', async () => {
    const r = await rig();
    r.host.setGoal(r.id, { objective: 'Ship the plan' });
    r.host.writeTodos(r.id, [{ content: 'Read the code', status: 'pending' }, { content: 'Make the change', status: 'pending' }]);
    await r.settle();

    r.host.setGoal(r.id, { objective: 'Ship the plan' });
    r.host.writeTodos(r.id, [{ content: 'Read the code', status: 'pending' }, { content: 'Make the change', status: 'pending' }]);
    // Step 2 is pending already: ticking it pending is not a change.
    r.host.tickTodo(r.id, { step: 2, status: 'pending' });
    await r.settle();

    expect(r.plans()).toHaveLength(0);
    expect(r.summaries()).toHaveLength(0);
    expect(r.host.planOf(r.id).todos.map((todo) => todo.content)).toEqual(['Read the code', 'Make the change']);
  });

  it('still publishes a real change, and coalesces a burst into one trailing summary', async () => {
    const r = await rig();
    r.host.setGoal(r.id, { objective: 'Ship the plan' });
    r.host.writeTodos(r.id, [{ content: 'Read the code', status: 'in_progress' }, { content: 'Make the change', status: 'pending' }]);
    await r.settle();

    // Five different lists in one tick: the first summary goes out at once, the rest arrive once when the window closes.
    for (let step = 0; step < 5; step += 1) {
      r.host.writeTodos(r.id, [
        { content: 'Read the code', status: 'completed' },
        { content: `Make the change ${step}`, status: step < 4 ? 'pending' : 'in_progress' },
      ]);
    }
    // Immediate: one summary for the first change, one plan event per change.
    expect(r.summaries()).toHaveLength(1);
    expect(r.plans()).toHaveLength(5);
    await sleep(400);
    const after = r.summaries();
    expect(after).toHaveLength(2);
    // The last summary carries the plan as it ended up, not the first state of the burst.
    const last = after[after.length - 1] as { session: { todosDone?: number; todosTotal?: number } };
    expect(last.session.todosTotal).toBe(2);
    expect(r.host.planOf(r.id).todos[1]!.status).toBe('in_progress');
  });
});
