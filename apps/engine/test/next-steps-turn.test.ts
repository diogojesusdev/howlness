import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { TimelineStore } from '../src/timeline.js';
import { tempDir } from './helpers/tmp.js';

/**
 * `suggest_next_steps` called twice in one turn: the second call revises the block the turn already has (same timeline
 * item id and position, one published id) instead of adding a second block under the reply. A new turn appends a new
 * block, as before.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('next-steps-turn-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function waitFor(check: () => boolean, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

async function rig() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: `scope_next_${Math.random().toString(36).slice(2, 8)}`, kind: 'folder', label: 'next', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  let during: (() => Promise<void>) | null = null;
  const fakeSession = {
    id: 'copilot-session-next',
    currentModelId: () => 'fake-model',
    catalog: () => ({ models: [] }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    prompt: async () => {
      const run = during;
      during = null;
      if (run) await run();
      return { stopReason: 'end_turn' };
    },
    cancel: () => undefined,
    whenIdle: async () => undefined,
    close: () => undefined,
    dispose: () => undefined,
  };
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  const hub = new EventHub();
  const published = vi.spyOn(hub, 'publish');
  const timeline = new TimelineStore();
  const host = new SessionHost({
    hub,
    timeline,
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async (options: { onEvent: (event: unknown) => void }) => ({
        ...fakeSession,
        prompt: () => {
          void options.onEvent;
          return fakeSession.prompt();
        },
      }),
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  const session = await host.create({ scope, title: 'next', prompt: 'Start.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
  const id = session.record.id;
  const nextEvents = () => published.mock.calls
    .map(([event]) => event)
    .filter((event) => event.type === 'next_steps' && event.sessionId === id);
  const nextItems = () => timeline.list(id).filter((item) => item.kind === 'next');
  const say = async (text: string, run: () => Promise<void>) => {
    during = run;
    await host.message(id, text);
    await waitFor(() => host.summary(host.records().find((record) => record.id === id)!).state !== 'running');
  };
  return { host, id, timeline, published, nextEvents, nextItems, say };
}

describe('suggest_next_steps in one turn', () => {
  it('replaces the block a turn already has and appends a new block in the following turn', async () => {
    const r = await rig();
    const first = [
      { label: 'First pick', action: { kind: 'send_prompt', prompt: 'first' } },
    ];
    const revised = [
      { label: 'Second pick', action: { kind: 'send_prompt', prompt: 'second' } },
      { label: 'Third pick', action: { kind: 'run_check', check: 'test' } },
    ];
    await r.say('Offer steps, then revise them.', async () => {
      const tools = r.host.copilotMcpTools(r.id);
      await tools.call('suggest_next_steps', { steps: first });
      await tools.call('suggest_next_steps', { steps: revised });
    });

    const items = r.nextItems();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'next', steps: revised });
    const firstId = items[0]!.id;

    const events = r.nextEvents();
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ itemId: firstId, steps: first });
    expect(events[1]).toMatchObject({ itemId: firstId, steps: revised });

    const nextTurn = [
      { label: 'Next turn pick', action: { kind: 'send_prompt', prompt: 'next' } },
    ];
    await r.say('A new turn offers its own steps.', async () => {
      await r.host.copilotMcpTools(r.id).call('suggest_next_steps', { steps: nextTurn });
    });

    const after = r.nextItems();
    expect(after).toHaveLength(2);
    expect(after[0]).toMatchObject({ id: firstId, steps: revised });
    expect(after[1]).toMatchObject({ steps: nextTurn });
    expect(after[1]!.id).not.toBe(firstId);

    const allEvents = r.nextEvents();
    expect(allEvents).toHaveLength(3);
    expect(allEvents[2]).toMatchObject({ itemId: after[1]!.id, steps: nextTurn });
  }, 30_000);
});
