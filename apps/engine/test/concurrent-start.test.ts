import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

/**
 * The Copilot CLI takes no system prompt from us, so the harness instructions travel with a prompt:
 * the first one, and the first one after the CLI compacts the conversation. Never on any other turn.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('concurrent-start-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('concurrent message starts', () => {
  it('starts one run and queues the other when two messages reach an idle session together', async () => {
    const { SessionHost } = await import('../src/sessions.js');
    const { EventHub } = await import('../src/ws.js');
    const scope: Scope = { id: 'scope_concurrent', kind: 'folder', label: 'concurrent', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const prompts: string[] = [];
    let active = 0;
    let overlapped = false;
    const fakeSession = {
      id: 'copilot-session-concurrent',
      currentModelId: () => 'fake-model',
      catalog: () => ({ models: [] }),
      contextSelection: () => ({ contextTier: null, contextOptions: [] }),
      prompt: async (text: string) => {
        if (active > 0) overlapped = true;
        active++;
        prompts.push(text);
        await new Promise((resolve) => setTimeout(resolve, 30));
        active--;
        return { stopReason: 'end_turn' };
      },
      cancel: () => undefined,
      whenIdle: async () => undefined,
      close: () => undefined,
      dispose: () => undefined,
    };
    const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
    const host = new SessionHost({
      hub: new EventHub(),
      timeline: { append: () => undefined, list: () => [], replace: () => undefined, read: () => [], remove: () => undefined } as never,
      scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
      settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
      models: { cached: () => [] } as never,
      copilot: {
        ready: async () => true,
        cachedStatus: () => null,
        cachedModels: () => [model],
        findModel: () => model,
        defaultModelReference: () => 'copilot/fake-model',
        reopenSession: async (options: { onEvent: (event: unknown) => void }) => {
          void options;
          return fakeSession;
        },
        closeSession: async () => undefined,
        deleteSession: async () => undefined,
      } as never,
      attachments: { textOf: async () => null } as never,
      secrets: { names: () => [] } as never,
    });

    const created = await host.create({ scope, title: 'concurrent', prompt: 'One.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    await created.settled;
    prompts.length = 0;

    const [a, b] = await Promise.all([
      host.message(created.record.id, 'Report A.', [], { from: 'app' }),
      host.message(created.record.id, 'Report B.', [], { from: 'app' }),
    ]);
    expect([a.queued, b.queued].sort()).toEqual([false, true]);
    for (let i = 0; i < 100 && prompts.length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(overlapped).toBe(false);
    expect(prompts).toHaveLength(2);
    expect(prompts.join('\n')).toContain('Report A.');
    expect(prompts.join('\n')).toContain('Report B.');
    // The first import of sessions.ts (PI types, every engine module) alone can take over 10 s on a busy machine.
  }, 60_000);
});
