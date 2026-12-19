import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalSessionValue, type Scope } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';
import { getAgent } from '../src/agents.js';
import { parseHook } from '../src/features/hooks/format.js';
import { leadRole } from '../src/coordination.js';
import { sanitizeStageChoice } from '../src/features/openspec/stages.js';
import { paths } from '../src/paths.js';

/**
 * The "Orchestrator" was renamed the Workspace Master: its session kind, preset id, message origin and tool name are
 * now `workspace-master` / `message_workspace_master`, and "Change master" reads "Change Master". Stored data from
 * before the rename (sessions/index.json, timeline rows, queued messages, stage settings, hook files) keeps working.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('workspace-master-rename-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const scope: Scope = { id: 'scope_rename', kind: 'folder', label: 'rename', path: '', addedAt: '2026-12-01T00:00:00Z' };

async function makeHost() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const { TimelineStore } = await import('../src/timeline.js');
  const timeline = new TimelineStore();
  const host = new SessionHost({
    hub: new EventHub(),
    timeline,
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: {} as never,
    copilot: { ready: async () => true, cachedStatus: () => null, findModel: () => null, defaultModelReference: () => null } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  return { host, timeline };
}

describe('the Workspace Master rename', () => {
  it('maps the old stored value for every place that saves it', () => {
    expect(canonicalSessionValue('orchestrator')).toBe('workspace-master');
    expect(canonicalSessionValue('workspace-master')).toBe('workspace-master');
    expect(canonicalSessionValue('work')).toBe('work');
  });

  it('reads a stored session of the old kind, preset and title as the Workspace Master', async () => {
    const dir = paths.sessionsDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify([
      {
        id: 'old-wm', scopeId: scope.id, title: 'Orchestrator', kind: 'orchestrator', presetId: 'orchestrator', state: 'idle',
        createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', cwd: dataDir, costUsd: 0, tokens: 0,
        lastTurnEndedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'old-cm', scopeId: scope.id, title: 'Change master · harden-auth', kind: 'orchestrator', presetId: 'orchestrator', state: 'idle',
        createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', cwd: dataDir, costUsd: 0, tokens: 0,
        openspec: { change: 'harden-auth', stage: null },
      },
    ]));
    const { host } = await makeHost();
    const wm = host.summaries(scope.id).find((session) => session.id === 'old-wm')!;
    expect(wm).toMatchObject({ kind: 'workspace-master', presetId: 'workspace-master', presetName: 'Workspace Master', title: 'Workspace Master' });
    expect(leadRole(wm)).toBe('workspace-master');
    expect(host.record('old-wm')).toMatchObject({ kind: 'workspace-master', presetId: 'workspace-master', title: 'Workspace Master' });
    const cm = host.summaries(scope.id).find((session) => session.id === 'old-cm')!;
    expect(cm).toMatchObject({ kind: 'workspace-master', title: 'Change Master · harden-auth' });
    expect(leadRole(cm)).toBe('change master');
  });

  it('refuses a user rename of a Change Master while its agent can still name it, and drops a legacy user-edit flag', async () => {
    const dir = paths.sessionsDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'index.json');
    const existing = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as unknown[] : [];
    fs.writeFileSync(file, JSON.stringify([...existing,
      {
        id: 'cm-rename', scopeId: scope.id, title: 'Old user title', kind: 'workspace-master', presetId: 'workspace-master', state: 'idle',
        createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', cwd: dataDir, costUsd: 0, tokens: 0,
        titleEdited: true,
        openspec: { change: 'harden-auth', stage: null },
      },
    ]));
    const { host: loaded } = await makeHost();
    const cm = loaded.record('cm-rename')!;
    expect(leadRole(cm)).toBe('change master');
    // The flag an old user rename left no longer pins the title; the stored title itself is kept.
    expect(cm).not.toHaveProperty('titleEdited');
    expect(cm.title).toBe('Old user title');
    await expect(loaded.rename('cm-rename', 'My own name', { byUser: true })).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/named after the feature it drives/),
    });
    expect(loaded.record('cm-rename')!.title).toBe('Old user title');
    // The Change Master's agent still names it (rename_session goes through rename without byUser).
    await loaded.rename('cm-rename', 'Show who booked each desk');
    expect(loaded.summaries(scope.id).find((item) => item.id === 'cm-rename')?.title).toBe('Show who booked each desk');
  });

  it('reads a stored message origin of "orchestrator" as the Workspace Master, in the timeline and the queue', async () => {
    const dir = paths.sessionsDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'old-wm.timeline.jsonl'), [
      JSON.stringify({ kind: 'user', id: 'u1', at: '2026-12-01T00:00:00.000Z', text: 'go on', from: 'orchestrator' }),
      JSON.stringify({ kind: 'assistant', id: 'm1', at: '2026-12-01T00:01:00.000Z', text: 'done' }),
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'old-wm.meta.json'), JSON.stringify({
      questions: [], secrets: [], approvals: [], subagents: [],
      queue: [{ id: 'q1', text: 'queued from the lead', createdAt: '2026-12-01T00:02:00.000Z', from: 'orchestrator' }],
    }));
    const { host, timeline } = await makeHost();
    // The engine's chat payload (what the UI renders) has the origin under its current name.
    expect(host.chat('old-wm').items[0]).toMatchObject({ kind: 'user', from: 'workspace-master' });
    expect(host.chat('old-wm').queue).toEqual([expect.objectContaining({ id: 'q1', from: 'workspace-master' })]);
    // A fresh timeline store reading the same file maps it too.
    const { TimelineStore } = await import('../src/timeline.js');
    expect(new TimelineStore().list('old-wm')[0]).toMatchObject({ kind: 'user', from: 'workspace-master' });
    expect(timeline.list('old-wm')[1]).toMatchObject({ kind: 'assistant' });
  });

  it('keeps the old persona id working in stage settings and in the preset lookup', () => {
    expect(sanitizeStageChoice({ presetId: 'orchestrator', thinking: 'high' })).toEqual({ presetId: 'workspace-master', thinking: 'high' });
    expect(sanitizeStageChoice({ presetId: 'workspace-master' })).toEqual({ presetId: 'workspace-master' });
    expect(getAgent('orchestrator', '')).toMatchObject({ id: 'workspace-master', name: 'Workspace Master' });
    expect(getAgent('workspace-master', '')).toMatchObject({ id: 'workspace-master', name: 'Workspace Master' });
  });

  it('reads a hook that named the old session kind as the Workspace Master', () => {
    const text = '---\nname: Lead guard\ntriggers: [before-tool-call]\nwhen:\n  sessionKinds: [orchestrator]\nactions: [deny]\n---\nWatch it.\n';
    const { hook, errors } = parseHook(text);
    expect(errors).toEqual([]);
    expect(hook.when?.sessionKinds).toEqual(['workspace-master']);
  });
});
