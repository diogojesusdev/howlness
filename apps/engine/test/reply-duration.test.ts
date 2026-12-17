import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EngineEvent, Scope, TimelineItem } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

/**
 * PI measures how long a request took on a monotonic clock and puts `durationMs` on the finished assistant message.
 * The engine passes that measured figure through to the stored reply and its live `message.end` event, and never
 * invents one when the backend did not report it.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('reply-duration-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
  process.env.HOWLNESS_FAKE_MODEL = '1';
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  delete process.env.HOWLNESS_FAKE_MODEL;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('reply generation time', () => {
  it('stores and publishes the duration PI measured for a finished reply', async () => {
    const { SessionHost } = await import('../src/sessions.js');
    const { EventHub } = await import('../src/ws.js');
    const { ModelHost } = await import('../src/pi/runtime.js');

    const settings = {
      backend: 'openrouter',
      defaultPresetId: null,
      defaultModel: null,
      defaultThinking: 'medium',
      approvalPolicy: { mode: 'all', denyPatterns: [], alwaysAllow: [] },
      allowedModels: {},
      lastUsed: {},
    };
    const scope: Scope = { id: 'scope_reply_duration', kind: 'folder', label: 'duration', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const hub = new EventHub();
    const events: EngineEvent[] = [];
    hub.subscribe((event) => events.push(event));
    const items: TimelineItem[] = [];
    const timeline = {
      append: (_id: string, item: TimelineItem) => { items.push(item); },
      list: () => items,
      read: () => items,
      replace: () => undefined,
      remove: () => undefined,
      removeItem: () => false,
    };
    const models = new ModelHost();
    await models.init();
    const host = new SessionHost({
      hub,
      timeline: timeline as never,
      scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
      settings: { get: () => settings, save: () => settings } as never,
      models: models as never,
      copilot: { ready: async () => false, cachedStatus: () => null, cachedModels: () => [] } as never,
      attachments: { textOf: async () => null, imageOf: async () => null, get: () => undefined } as never,
      secrets: { names: () => [] } as never,
    });

    const created = await host.create({
      scope,
      title: 'timed reply',
      prompt: '[echo] A timed reply.',
      cwd: dataDir,
      backend: 'openrouter',
      presetId: 'default',
      wait: true,
    });
    await created.settled;
    await new Promise((resolve) => setTimeout(resolve, 50));

    const reply = items.find((item): item is Extract<TimelineItem, { kind: 'assistant' }> => item.kind === 'assistant' && item.text.includes('A timed reply'));
    expect(reply).toBeDefined();
    expect(typeof reply!.durationMs).toBe('number');
    expect(reply!.durationMs!).toBeGreaterThanOrEqual(0);
    expect(reply!.durationMs!).toBeLessThan(60_000);

    const ended = events.find((event) => event.type === 'message.end' && event.text.includes('A timed reply')) as
      | Extract<EngineEvent, { type: 'message.end' }>
      | undefined;
    expect(ended).toBeDefined();
    expect(ended!.durationMs).toBe(reply!.durationMs);

    await host.dispose();
    await models.mock?.close();
  }, 60_000);
});
