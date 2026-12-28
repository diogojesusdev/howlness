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

async function waitFor(check: () => boolean, ms = 20_000): Promise<void> {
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
  const say = async (text: string, run: () => Promise<void>, from?: 'internal') => {
    during = run;
    await host.message(id, text, [], from ? { from } : {});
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

describe('suggest_next_steps across an internal follow-up turn', () => {
  const steps = (label: string) => [
    { label, hint: `${label} hint`, prompt: `run ${label}`, action: { kind: 'send_prompt' as const, prompt: `run ${label}` } },
  ];

  it('replaces the prompt block in place when a hidden internal turn calls it again', async () => {
    const r = await rig();
    const first = steps('First pick');
    const revised = steps('Revised pick');
    await r.say('Offer steps.', async () => {
      await r.host.copilotMcpTools(r.id).call('suggest_next_steps', { steps: first });
    });
    const items = r.nextItems();
    expect(items).toHaveLength(1);
    const blockId = items[0]!.id;
    const position = r.timeline.list(r.id).findIndex((item) => item.kind === 'next');

    await r.say('', async () => {
      await r.host.copilotMcpTools(r.id).call('suggest_next_steps', { steps: revised });
    }, 'internal');

    const after = r.nextItems();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: blockId, steps: revised });
    // Same position: still the block of the prompt, ahead of the hidden internal message.
    const timeline = r.timeline.list(r.id);
    expect(timeline.findIndex((item) => item.kind === 'next')).toBe(position);
    expect(timeline[position]!.id).toBe(blockId);
    expect(timeline.some((item) => item.kind === 'user' && item.from === 'internal')).toBe(true);
    expect(timeline.findIndex((item) => item.kind === 'user' && item.from === 'internal')).toBeGreaterThan(position);

    const events = r.nextEvents();
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ itemId: blockId, steps: first });
    expect(events[1]).toMatchObject({ itemId: blockId, steps: revised });
  }, 30_000);

  it('keeps a sole internal-turn block, lets a later internal turn revise it, and starts fresh on a new prompt', async () => {
    const r = await rig();
    // The real turn offers no steps: the internal turn's block is the only one there is, and it must show.
    await r.say('No steps here.', async () => undefined);
    await r.say('', async () => {
      await r.host.copilotMcpTools(r.id).call('suggest_next_steps', { steps: steps('Only internal') });
    }, 'internal');
    const sole = r.nextItems();
    expect(sole).toHaveLength(1);
    expect(sole[0]).toMatchObject({ steps: steps('Only internal') });
    const soleId = sole[0]!.id;

    await r.say('', async () => {
      await r.host.copilotMcpTools(r.id).call('suggest_next_steps', { steps: steps('Only internal revised') });
    }, 'internal');
    const revisedSole = r.nextItems();
    expect(revisedSole).toHaveLength(1);
    expect(revisedSole[0]).toMatchObject({ id: soleId, steps: steps('Only internal revised') });

    // A new message from the user starts a new prompt: its block is new, and a later internal turn revises that one.
    await r.say('Next prompt.', async () => {
      await r.host.copilotMcpTools(r.id).call('suggest_next_steps', { steps: steps('Next prompt pick') });
    });
    const two = r.nextItems();
    expect(two).toHaveLength(2);
    expect(two[0]).toMatchObject({ id: soleId, steps: steps('Only internal revised') });
    expect(two[1]).toMatchObject({ steps: steps('Next prompt pick') });
    expect(two[1]!.id).not.toBe(soleId);
    const secondId = two[1]!.id;

    await r.say('', async () => {
      await r.host.copilotMcpTools(r.id).call('suggest_next_steps', { steps: steps('Next prompt revised') });
    }, 'internal');
    const three = r.nextItems();
    expect(three).toHaveLength(2);
    expect(three[0]).toMatchObject({ id: soleId, steps: steps('Only internal revised') });
    expect(three[1]).toMatchObject({ id: secondId, steps: steps('Next prompt revised') });
  }, 30_000);

  it('does not overwrite a capability card with an internal turn\'s suggested steps', async () => {
    const r = await rig();
    const card = {
      kind: 'next' as const,
      id: 'n_capability_card',
      at: '2026-12-18T10:00:00.000Z',
      steps: [{ label: 'Turn on demo', hint: 'Enables the skill.', prompt: 'Asked by the agent', action: { kind: 'capability' as const, target: 'skill' as const, name: 'demo', state: 'on' } }],
    };
    // A card from the prompt the internal turn follows: the hidden turn's steps must add their own block.
    await r.say('Ask for a card.', async () => {
      r.timeline.append(r.id, card);
    });
    await r.say('', async () => {
      await r.host.copilotMcpTools(r.id).call('suggest_next_steps', { steps: steps('After card') });
    }, 'internal');
    const items = r.nextItems();
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject(card);
    expect(items[1]).toMatchObject({ steps: steps('After card') });
    expect(items[1]!.id).not.toBe(card.id);
  }, 30_000);
});
