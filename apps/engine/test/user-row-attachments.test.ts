import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Scope, TimelineItem } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

/**
 * The live `message.user` event names the prompt's files, so a window draws its `#n` chips without having to remember
 * what a page sent: a prompt that started from the queue, one another window queued, and one that arrives after a
 * reload all carry their attachments in the row itself. The stored row already does; this is the live copy of it.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('user-row-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const shot = { id: 'att_shot', number: 1, name: 'shot.png', kind: 'image' as const, mime: 'image/png', size: 12 };

describe('the user row a window receives', () => {
  it('publishes the row with its numbered attachments, as the thread stores them', async () => {
    const { SessionHost } = await import('../src/sessions.js');
    const { EventHub } = await import('../src/ws.js');
    const scope: Scope = { id: 'scope_user_row', kind: 'folder', label: 'row', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const items: TimelineItem[] = [];
    const hub = new EventHub();
    const publish = vi.spyOn(hub, 'publish');
    const fakeSession = {
      id: 'copilot-session-row',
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
    const host = new SessionHost({
      hub,
      timeline: { append: (_sessionId: string, item: TimelineItem) => { items.push(item); }, list: () => [], replace: () => undefined, read: () => [], remove: () => undefined } as never,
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
      attachments: { textOf: async () => null, imageOf: async () => null, get: () => undefined } as never,
      secrets: { names: () => [] } as never,
    });

    const created = await host.create({ scope, title: 'row', prompt: 'First.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    await created.settled;

    await host.message(created.record.id, 'Second, with a picture.', [shot]);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const events = publish.mock.calls.map(([event]) => event).filter((event) => event.type === 'message.user' && event.text.startsWith('Second'));
    expect(events).toHaveLength(1);
    expect((events[0] as { attachments?: unknown }).attachments).toEqual([shot]);
    // The event and the stored row agree, so a row that arrives either way shows the same chips.
    const stored = items.filter((item) => item.kind === 'user' && item.text.startsWith('Second'));
    expect(stored.map((item) => (item.kind === 'user' ? item.attachments : undefined))).toEqual([[shot]]);

    // A prompt without files names none, so nothing draws a chip for it.
    await host.message(created.record.id, 'Third, text only.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const third = publish.mock.calls.map(([event]) => event).find((event) => event.type === 'message.user' && event.text.startsWith('Third'));
    expect((third as { attachments?: unknown } | undefined)?.attachments).toBeUndefined();
  }, 30_000);
});
