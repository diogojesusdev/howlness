import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('lead-sessions-');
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

const record = (id: string, scopeId: string, over: Record<string, unknown> = {}) => ({
  id, scopeId, title: id, kind: 'workspace-master', presetId: 'workspace-master', state: 'idle',
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', cwd: dataDir, costUsd: 0, tokens: 0,
  ...over,
});

async function makeHost(scope: Scope) {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const { TimelineStore } = await import('../src/timeline.js');
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  return new SessionHost({
    hub: new EventHub(),
    timeline: new TimelineStore(),
    scopes: { get: (id: string) => (id === scope.id ? scope : null), ensureCwd: async (item: Scope) => item.path } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => [model],
      listModels: async () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async () => ({
        id: 'cs-1',
        currentModelId: () => 'fake-model',
        catalog: () => ({ models: [] }),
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
}

const scope = (id = 'scope_leads', dir = dataDir): Scope => ({ id, kind: 'folder', label: id, path: dir, addedAt: '2026-12-01T00:00:00Z' });

describe('lead session lifecycle', () => {
  it('refuses to archive a Change Master even for the engine, while a restore and an ordinary archive work', async () => {
    const { paths } = await import('../src/paths.js');
    fs.mkdirSync(paths.sessionsDir(), { recursive: true });
    fs.writeFileSync(path.join(paths.sessionsDir(), 'index.json'), JSON.stringify([
      record('cm', scope().id, { openspec: { change: 'harden-auth', stage: null }, archivedAt: null }),
      record('cm-archived', scope().id, { openspec: { change: 'archived-change', stage: null }, archivedAt: '2026-12-21T10:15:03.000Z' }),
      record('plain', scope().id, { title: 'Ordinary', kind: 'work', presetId: 'default' }),
    ]));
    const host = await makeHost(scope());
    await expect(host.archive('cm', true, { system: true })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/always kept/) });
    await expect(host.archive('cm', true)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/always kept/) });
    expect(host.record('cm')!.archivedAt ?? null).toBeNull();
    await host.archive('cm-archived', false, { system: true });
    expect(host.record('cm-archived')!.archivedAt ?? null).toBeNull();
    await host.archive('plain', true, { system: true });
    expect(host.record('plain')!.archivedAt).toBeTruthy();
  });

  it('leaves a Workspace Master without skills even when the workspace offers the openspec skill', async () => {
    const workspace = path.join(dataDir, 'workspace-with-openspec');
    const skill = path.join(workspace, '.claude', 'skills', 'openspec');
    fs.mkdirSync(skill, { recursive: true });
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: openspec\ndescription: OpenSpec workflow\n---\n\nBody.\n');
    const wsScope = scope('scope_ws', workspace);
    const { listSkills } = await import('../src/skills.js');
    expect(listSkills(workspace, wsScope.id).some((item) => item.name === 'openspec' && !item.disabled)).toBe(true);
    const host = await makeHost(wsScope);
    const opened = await host.ensureWorkspaceMaster(wsScope);
    expect(opened.created).toBe(true);
    expect(host.record(opened.session.id)!.skills).toEqual([]);
  });
});
