import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

/**
 * The session index is written from a timer. A test that restored `HOWLNESS_DATA_DIR` before that timer fired
 * once wrote its single session over the real index in the user's data folder and every session was lost.
 */
let dataDir = '';
let otherDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('pinned-paths-');
  otherDir = tempDir('pinned-paths-other-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(otherDir, { recursive: true, force: true });
});

describe('session files stay where the host was created', () => {
  it('writes the index to its own data directory even after the environment points elsewhere', async () => {
    const { SessionHost } = await import('../src/sessions.js');
    const { EventHub } = await import('../src/ws.js');
    const scope: Scope = { id: 'scope_pinned', kind: 'folder', label: 'pinned', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const prompts: string[] = [];
    const fakeSession = {
      id: 'copilot-session-pinned',
      currentModelId: () => 'fake-model',
      catalog: () => ({ models: [] }),
      contextSelection: () => ({ contextTier: null, contextOptions: [] }),
      prompt: async (text: string) => {
        prompts.push(text);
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

    const created = await host.create({ scope, title: 'pinned', prompt: 'One.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    await created.settled;
    // What the test above did: hand the data directory back while the debounced save was still pending.
    process.env.HOWLNESS_DATA_DIR = otherDir;
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(fs.existsSync(path.join(otherDir, 'sessions', 'index.json'))).toBe(false);
    expect(fs.existsSync(path.join(otherDir, 'sessions'))).toBe(false);
    const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'sessions', 'index.json'), 'utf8')) as Array<{ id: string }>;
    expect(stored.map((item) => item.id)).toContain(created.record.id);
  }, 60_000);
});
