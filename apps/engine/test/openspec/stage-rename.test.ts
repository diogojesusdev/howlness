import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from '../helpers/tmp.js';

/**
 * A stage that was renamed since a session was stored: the stored tag (Feature env) still means the stage it is called
 * now (K8s env). Loaded once on start, and read under the current name everywhere the session is a summary.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('stage-rename-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('a stored session of a renamed stage', () => {
  it('loads as the stage\'s current name (Feature env -> K8s env), in its tag and its title', async () => {
    const { SessionHost } = await import('../../src/sessions.js');
    const { EventHub } = await import('../../src/ws.js');
    const scope: Scope = { id: 'scope_rename', kind: 'folder', label: 'rename', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const index = path.join(dataDir, 'sessions', 'index.json');
    fs.mkdirSync(path.dirname(index), { recursive: true });
    fs.writeFileSync(index, JSON.stringify([{
      id: 'old-k8s', scopeId: scope.id, title: 'K8s env · harden-auth', kind: 'work', state: 'idle',
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', cwd: dataDir, costUsd: 0, tokens: 0,
      openspec: { change: 'harden-auth', stage: 'Feature env' },
      lastTurnEndedAt: '2026-12-01T00:00:00.000Z',
    }]));
    const host = new SessionHost({
      hub: new EventHub(),
      timeline: { append: () => undefined, list: () => [], replace: () => undefined, read: () => [], remove: () => undefined } as never,
      scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
      settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
      models: {} as never,
      copilot: { ready: async () => true, cachedStatus: () => null, findModel: () => null, defaultModelReference: () => null } as never,
      attachments: { textOf: async () => null } as never,
      secrets: { names: () => [] } as never,
    });
    const summary = host.summaries(scope.id).find((session) => session.id === 'old-k8s');
    expect(summary?.openspec).toEqual({ change: 'harden-auth', stage: 'K8s env' });
    expect(summary?.title).toBe('K8s env · harden-auth');
    // The record is migrated once on load, so every reader (its runs, the supersede rule, the OpenSpec tools) sees
    // the stage's current name.
    expect(host.record('old-k8s')?.openspec?.stage).toBe('K8s env');
  });
});
