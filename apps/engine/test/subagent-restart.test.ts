import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope, TimelineItem } from '@howlness/protocol';
import { paths } from '../src/paths.js';
import { readJson, writeJson } from '../src/store.js';
import { tempDir } from './helpers/tmp.js';

/**
 * A restart leaves sub-agents behind: the launcher's meta still says `running`, and the card in the thread claims work
 * that cannot be happening. The engine settles both at boot, so the reader sees the block ended (interrupted) instead
 * of a phantom, or of no block at all. The files are written the way a killed process leaves them, and the second host
 * over the same data folder is the restart.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('subagent-restart-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

type Host = InstanceType<typeof import('../src/sessions.js').SessionHost>;

async function makeHost(scope: Scope): Promise<{ host: Host; timeline: InstanceType<typeof import('../src/timeline.js').TimelineStore> }> {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const { TimelineStore } = await import('../src/timeline.js');
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  const session = {
    id: 'copilot-session-sub',
    currentModelId: () => 'fake-model',
    catalog: () => ({ models: [] }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    prompt: async () => ({ stopReason: 'end_turn' }),
    cancel: () => undefined,
    whenIdle: async () => undefined,
    close: () => undefined,
    dispose: () => undefined,
    setModel: async () => undefined,
    setEffort: async () => undefined,
  };
  const timeline = new TimelineStore();
  const host = new SessionHost({
    hub: new EventHub(),
    timeline,
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => [model],
      listModels: async () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async (options: { onEvent: (event: unknown) => void }) => ({ ...session, onEvent: options.onEvent }),
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  return { host, timeline };
}

/** What a process killed mid-turn leaves on disk: the launcher's entry and the thread's card both still say running. */
async function leaveRunningSubagent(parentId: string, childId: string, name: string): Promise<void> {
  const at = '2026-12-17T10:00:00.000Z';
  writeJson(paths.sessionMeta(parentId), {
    questions: [],
    approvals: [],
    subagents: [{ childId, parentId, name, task: 'Explore the settings page and report', presetId: 'explorer', state: 'running', startedAt: at, tokens: 12, toolCalls: 3 }],
    queue: [],
    inbox: [],
    plan: { goal: null, todos: [] },
    artifacts: [],
    turns: [],
    attachmentNumbers: {},
  });
  const { TimelineStore } = await import('../src/timeline.js');
  const timeline = new TimelineStore();
  timeline.append(parentId, { kind: 'subagent', id: `sa_${childId}`, at, childId, name, task: 'Explore the settings page and report', state: 'running' });
  timeline.flush();
}

const subagentCards = (host: Host, parentId: string): Array<Extract<TimelineItem, { kind: 'subagent' }>> =>
  host.chat(parentId).items.filter((item): item is Extract<TimelineItem, { kind: 'subagent' }> => item.kind === 'subagent');

describe('a restart settles the sub-agents it killed', () => {
  it('marks the launcher\'s entry and its thread card interrupted, and keeps the card', async () => {
    const scope: Scope = { id: 'scope_sub_restart', kind: 'folder', label: 'subs', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const first = await makeHost(scope);
    const parent = await first.host.create({ scope, title: 'spawner', prompt: undefined, cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    const child = await first.host.create({ scope, title: 'explorer-run · Explore', prompt: undefined, cwd: dataDir, backend: 'copilot', presetId: 'explorer', parentId: parent.record.id, wait: true });
    // The child was mid-turn when the process died: the index is written as the engine keeps it, with the child running.
    await new Promise((resolve) => setTimeout(resolve, 400));
    const index = readJson<Array<{ id: string; state: string }>>(paths.sessionIndex(), []);
    expect(index.length).toBe(2);
    writeJson(paths.sessionIndex(), index.map((record) => (record.id === child.record.id ? { ...record, state: 'running' } : record)));
    await leaveRunningSubagent(parent.record.id, child.record.id, 'explorer-run');

    const restarted = await makeHost(scope);
    const chat = restarted.host.chat(parent.record.id);
    expect(chat.subagents).toHaveLength(1);
    expect(chat.subagents[0]).toMatchObject({ state: 'interrupted', name: 'explorer-run' });
    expect(chat.subagents[0]?.reason).toMatch(/app stopped/);
    const card = subagentCards(restarted.host, parent.record.id)[0];
    expect(card?.state).toBe('interrupted');
    expect(card?.name).toBe('explorer-run');
    expect(card?.text).toContain('never finished');
    // Its own session is still there: what it had done is not lost with the card.
    expect(restarted.host.hasSession(child.record.id)).toBe(true);
  }, 30_000);

  it('leaves a sub-agent that already ended alone', async () => {
    const scope: Scope = { id: 'scope_sub_done', kind: 'folder', label: 'done', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const first = await makeHost(scope);
    const parent = await first.host.create({ scope, title: 'spawner', prompt: undefined, cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    await new Promise((resolve) => setTimeout(resolve, 400));
    await leaveRunningSubagent(parent.record.id, 'ghost-child', 'reader');
    // A finished entry, written the way `#subagentEnded` leaves it.
    const meta = readJson<Record<string, unknown>>(paths.sessionMeta(parent.record.id), {});
    writeJson(paths.sessionMeta(parent.record.id), {
      ...meta,
      subagents: [{ childId: 'ghost-child', parentId: parent.record.id, name: 'reader', task: 'Read one file', state: 'done', outcome: 'complete', startedAt: '2026-12-17T09:00:00.000Z', endedAt: '2026-12-17T09:01:00.000Z', tokens: 5, toolCalls: 1 }],
    });
    const restarted = await makeHost(scope);
    expect(restarted.host.chat(parent.record.id).subagents[0]).toMatchObject({ state: 'done', outcome: 'complete' });
  }, 30_000);
});
