import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EngineEvent, Scope, TimelineItem } from '@howlness/protocol';
import { TimelineStore } from '../src/timeline.js';
import { tempDir } from './helpers/tmp.js';

/**
 * The whole turn's wall time (`prepMs + durationMs` of the turn record) is attached to the turn's final assistant
 * item as `turnMs` — once, when the turn settles as done. Intermediate messages of the turn carry only their own
 * generation time (`durationMs`), and an aborted turn carries no `turnMs` at all.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('turn-time-');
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

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type CopilotEvent = Record<string, unknown>;

async function rig() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: `scope_turntime_${Math.random().toString(36).slice(2, 8)}`, kind: 'folder', label: 'turn time', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  let emit: ((event: CopilotEvent) => void) | null = null;
  let during: (() => Promise<{ stopReason: string }>) | null = null;
  const fakeSession = {
    id: 'copilot-session-turn-time',
    currentModelId: () => 'fake-model',
    catalog: () => ({ models: [] }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    prompt: async () => {
      const run = during;
      during = null;
      return run ? run() : { stopReason: 'end_turn' };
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
      reopenSession: async (options: { onEvent: (event: CopilotEvent) => void }) => {
        emit = options.onEvent;
        return { ...fakeSession };
      },
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  const created = await host.create({ scope, title: 'turn time', prompt: 'Start.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
  await created.settled;
  const id = created.record.id;
  const say = async (text: string, run: () => Promise<{ stopReason: string }>) => {
    during = run;
    await host.message(id, text, []);
    await waitFor(() => host.summary(host.records().find((record) => record.id === id)!).state !== 'running');
  };
  const assistants = () => timeline.list(id).filter((item): item is Extract<TimelineItem, { kind: 'assistant' }> => item.kind === 'assistant');
  const itemEvents = () => published.mock.calls
    .map(([event]) => event as EngineEvent)
    .filter((event): event is Extract<EngineEvent, { type: 'timeline.item' }> => event.type === 'timeline.item' && event.sessionId === id);
  return { host, id, say, emit: (event: CopilotEvent) => emit?.(event), assistants, itemEvents };
}

describe('the whole turn time on the reply', () => {
  it('puts turnMs on the final assistant item only, and publishes it for the live thread', async () => {
    const r = await rig();
    await r.say('Do the work.', async () => {
      r.emit({ type: 'assistant.end', text: 'Looking at the files first.', final: false, durationMs: 10 });
      await delay(60);
      r.emit({ type: 'assistant.end', text: 'The work is done.', final: true, durationMs: 25 });
      return { stopReason: 'end_turn' };
    });

    const items = r.assistants();
    const intermediate = items.find((item) => item.text === 'Looking at the files first.');
    const final = items.find((item) => item.text === 'The work is done.');
    expect(intermediate).toBeDefined();
    expect(final).toBeDefined();
    expect(intermediate!.durationMs).toBe(10);
    expect('turnMs' in intermediate!).toBe(false);
    expect(final!.durationMs).toBe(25);
    expect(typeof final!.turnMs).toBe('number');
    expect(final!.turnMs!).toBeGreaterThanOrEqual(final!.durationMs!);
    expect(final!.turnMs!).toBeGreaterThanOrEqual(60);

    const update = r.itemEvents().find((event) => event.item.id === final!.id);
    expect(update).toBeDefined();
    expect(update!.item).toMatchObject({ kind: 'assistant', id: final!.id, turnMs: final!.turnMs });

    await r.host.dispose();
  }, 30_000);

  it('leaves the final item without turnMs when the turn is aborted', async () => {
    const r = await rig();
    await r.say('Start something.', async () => {
      r.emit({ type: 'assistant.end', text: 'Stopping here.', final: true, durationMs: 15 });
      return { stopReason: 'cancelled' };
    });

    const item = r.assistants().find((entry) => entry.text === 'Stopping here.');
    expect(item).toBeDefined();
    expect(item!.durationMs).toBe(15);
    expect('turnMs' in item!).toBe(false);
    expect(r.itemEvents().some((event) => event.item.id === item!.id)).toBe(false);

    await r.host.dispose();
  }, 30_000);

  it('keeps one row and puts the turn time on it when the answer is repeated after a bookkeeping tool', async () => {
    const r = await rig();
    await r.say('Say it once.', async () => {
      r.emit({ type: 'assistant.end', text: 'Same answer.', final: true, durationMs: 12 });
      await r.host.copilotMcpTools(r.id).call('suggest_next_steps', { steps: [{ label: 'Next', action: { kind: 'send_prompt', prompt: 'next' } }] });
      await delay(40);
      r.emit({ type: 'assistant.end', text: 'Same answer.', final: true, durationMs: 18 });
      return { stopReason: 'end_turn' };
    });

    const rows = r.assistants().filter((item) => item.text === 'Same answer.');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.durationMs).toBe(12);
    expect(typeof rows[0]!.turnMs).toBe('number');
    expect(rows[0]!.turnMs!).toBeGreaterThanOrEqual(18);
    expect(rows[0]!.turnMs!).toBeGreaterThanOrEqual(40);
    const update = r.itemEvents().find((event) => event.item.id === rows[0]!.id);
    expect(update).toBeDefined();
    expect(update!.item).toMatchObject({ id: rows[0]!.id, turnMs: rows[0]!.turnMs });

    await r.host.dispose();
  }, 30_000);
});
