import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('side-chat-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(() => {
  fs.rmSync(path.join(dataDir, 'sessions'), { recursive: true, force: true });
});

const scope = (): Scope => ({ id: 'scope_side', kind: 'folder', label: 'side', path: dataDir, addedAt: '2026-12-01T00:00:00Z' });

const record = (id: string, over: Record<string, unknown> = {}) => ({
  id, scopeId: scope().id, title: id, kind: 'work', presetId: 'default', state: 'idle', backend: 'copilot', model: 'copilot/fake-model',
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', cwd: dataDir, costUsd: 0, tokens: 0,
  ...over,
});

async function makeHost() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const { TimelineStore } = await import('../src/timeline.js');
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  const timeline = new TimelineStore();
  const host = new SessionHost({
    hub: new EventHub(),
    timeline,
    scopes: { get: (id: string) => (id === scope().id ? scope() : null), ensureCwd: async (item: Scope) => item.path } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => [model],
      listModels: async () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async (options: { sessionId?: string | null }) => ({
        id: options.sessionId ?? `cs-${Math.random()}`,
        currentModelId: () => 'fake-model',
        catalog: () => ({ models: [model] }),
        contextSelection: () => ({ contextTier: null, contextOptions: [] }),
        prompt: async () => ({ stopReason: 'end_turn' }),
        cancel: () => undefined,
        whenIdle: async () => undefined,
        close: () => undefined,
        dispose: () => undefined,
      }),
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  return { host, timeline };
}

async function seed(records: unknown[]) {
  const { paths } = await import('../src/paths.js');
  fs.mkdirSync(paths.sessionsDir(), { recursive: true });
  fs.writeFileSync(path.join(paths.sessionsDir(), 'index.json'), JSON.stringify(records));
}

describe('side chats', () => {
  it('copies the conversation, stays out of every list, and keeps one per session', async () => {
    await seed([record('main')]);
    const { host, timeline } = await makeHost();
    timeline.seed('main', [{ id: 'a', kind: 'assistant', text: 'The answer is 42.', at: '2026-12-01T00:00:00.000Z' }] as never);

    const side = await host.startSideChat('main');
    expect(side.sideOf).toBe('main');
    expect(host.summaries().map((item) => item.id)).toEqual(['main']);
    expect(host.sideChats().map((item) => item.id)).toEqual([side.id]);
    expect(timeline.list(side.id).some((item) => item.kind === 'assistant')).toBe(true);
    expect(timeline.list('main')).toHaveLength(1);

    const second = await host.startSideChat('main', { blank: true });
    expect(host.sideChats().map((item) => item.id)).toEqual([second.id]);
    expect(host.record(side.id)).toBeNull();
    expect(timeline.list(second.id)).toHaveLength(0);
  });

  it('is refused for a side chat, a hook run and a shared session', async () => {
    await seed([
      record('main'),
      record('hook', { hookRun: { hookId: 'h', hookName: 'Hook', sessionId: 'main' } }),
      record('shared', { sharedId: 'remote-1' }),
    ]);
    const { host } = await makeHost();
    const side = await host.startSideChat('main', { blank: true });
    await expect(host.startSideChat(side.id)).rejects.toMatchObject({ status: 409 });
    await expect(host.startSideChat('hook')).rejects.toMatchObject({ status: 409 });
    await expect(host.startSideChat('shared')).rejects.toMatchObject({ status: 409 });
    await expect(host.startSideChat('nope')).rejects.toMatchObject({ status: 404 });
  });

  it('is kept as a normal session, listed from then on', async () => {
    await seed([record('main')]);
    const { host } = await makeHost();
    const side = await host.startSideChat('main', { blank: true });
    const kept = await host.keepSideChat(side.id);
    expect(kept.sideOf ?? null).toBeNull();
    expect(host.sideChats()).toHaveLength(0);
    expect(host.summaries().map((item) => item.id).sort()).toEqual([side.id, 'main'].sort());
    await expect(host.keepSideChat('main')).rejects.toMatchObject({ status: 404 });
  });

  it('goes with its session, and is never exported or moved to another backend', async () => {
    await seed([record('main')]);
    const { host } = await makeHost();
    const side = await host.startSideChat('main', { blank: true });
    await expect(host.switchBackend(side.id, { backend: 'openrouter' })).rejects.toMatchObject({ status: 409 });
    await host.remove('main');
    expect(host.record('main')).toBeNull();
    expect(host.record(side.id)).toBeNull();
  });
});

describe('side chat tools', () => {
  it('drops every tool that changes anything and says the chat is read-only', async () => {
    const { sideChatPreset, SIDE_CHAT_BLOCKED } = await import('../src/policy.js');
    const preset = sideChatPreset({ id: 'p', name: 'p', tools: ['read', 'edit', 'bash', 'grep'], systemPromptAppend: 'Be kind.' } as never) as { tools: string[]; excludeTools: string[]; systemPromptAppend: string };
    expect(preset.tools).toEqual(['read', 'grep']);
    for (const name of ['edit', 'bash', 'task', 'start_session', 'message_session']) {
      expect(SIDE_CHAT_BLOCKED.has(name)).toBe(true);
      expect(preset.excludeTools).toContain(name);
    }
    expect(preset.systemPromptAppend).toMatch(/Be kind\.[\s\S]*read-only/);
  });
});
