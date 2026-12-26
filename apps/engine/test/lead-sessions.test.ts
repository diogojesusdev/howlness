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

interface CopilotLog {
  opened: Array<string | null>;
  prompts: string[];
  deleted: string[];
}

async function makeHost(scope: Scope, log: CopilotLog = { opened: [], prompts: [], deleted: [] }) {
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
      reopenSession: async (options: { sessionId?: string | null }) => {
        log.opened.push(options.sessionId ?? null);
        return {
          id: options.sessionId ?? `cs-${log.opened.length}`,
          currentModelId: () => 'fake-model',
          catalog: () => ({ models: [model] }),
          contextSelection: () => ({ contextTier: null, contextOptions: [] }),
          prompt: async (text: string) => {
            log.prompts.push(text);
            return { stopReason: 'end_turn' };
          },
          cancel: () => undefined,
          whenIdle: async () => undefined,
          close: () => undefined,
          dispose: () => undefined,
        };
      },
      closeSession: async () => undefined,
      deleteSession: async (id: string) => { log.deleted.push(id); },
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
}

const scope = (id = 'scope_leads', dir = dataDir): Scope => ({ id, kind: 'folder', label: id, path: dir, addedAt: '2026-12-01T00:00:00Z' });

describe('lead session lifecycle', () => {
  it('refuses to archive a lead even for the engine, while a restore and an ordinary archive work', async () => {
    const { paths } = await import('../src/paths.js');
    fs.mkdirSync(paths.sessionsDir(), { recursive: true });
    fs.writeFileSync(path.join(paths.sessionsDir(), 'index.json'), JSON.stringify([
      record('wm', scope().id, { title: 'Workspace Master' }),
      record('wm-archived', scope().id, { title: 'Workspace Master', archivedAt: '2026-12-21T10:15:03.000Z' }),
      record('cm', scope().id, { openspec: { change: 'harden-auth', stage: null }, archivedAt: null }),
      record('cm-archived', scope().id, { openspec: { change: 'archived-change', stage: null }, archivedAt: '2026-12-21T10:15:03.000Z' }),
      record('plain', scope().id, { title: 'Ordinary', kind: 'work', presetId: 'default' }),
    ]));
    const host = await makeHost(scope());
    for (const id of ['cm', 'wm']) {
      await expect(host.archive(id, true, { system: true })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/always kept/) });
      await expect(host.archive(id, true)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/always kept/) });
      expect(host.record(id)!.archivedAt ?? null).toBeNull();
    }
    await host.archive('cm-archived', false, { system: true });
    expect(host.record('cm-archived')!.archivedAt ?? null).toBeNull();
    await host.archive('wm-archived', false, { system: true });
    expect(host.record('wm-archived')!.archivedAt ?? null).toBeNull();
    await host.archive('plain', true, { system: true });
    expect(host.record('plain')!.archivedAt).toBeTruthy();
  });

  it('never deletes a lead, even through a cascade, while ordinary children and hook runs still go', async () => {
    const { paths } = await import('../src/paths.js');
    fs.mkdirSync(paths.sessionsDir(), { recursive: true });
    fs.writeFileSync(path.join(paths.sessionsDir(), 'index.json'), JSON.stringify([
      record('wm', scope().id),
      record('cm', scope().id, { openspec: { change: 'harden-auth', stage: null } }),
      record('parent', scope().id, { kind: 'work', presetId: 'default' }),
      record('child', scope().id, { kind: 'work', presetId: 'default', parentId: 'parent' }),
      record('lead-child', scope().id, { openspec: { change: 'side', stage: null }, parentId: 'parent' }),
      record('hook', scope().id, { kind: 'work', presetId: 'default', hookRun: { hookId: 'h', hookName: 'Hook', sessionId: 'parent' } }),
      record('plain', scope().id, { kind: 'work', presetId: 'default' }),
    ]));
    const host = await makeHost(scope());
    for (const id of ['wm', 'cm']) {
      await expect(host.remove(id)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/always kept/) });
      expect(host.record(id)).toBeDefined();
    }
    await host.remove('parent');
    expect(host.record('parent')).toBeNull();
    // Its ordinary child and its hidden hook run went with it; a lead never does.
    expect(host.record('child')).toBeNull();
    expect(host.record('hook')).toBeNull();
    expect(host.record('lead-child')).not.toBeNull();
    expect(host.record('wm')).not.toBeNull();
    expect(host.record('cm')).not.toBeNull();
    // An ordinary session is still deleted.
    await host.remove('plain');
    expect(host.record('plain')).toBeNull();
  });

  it('clears a lead history in place, keeping the record, its identity and artifacts, resetting its own cost and tokens, and starts a fresh conversation next', async () => {
    const { paths } = await import('../src/paths.js');
    const { writeJson } = await import('../src/store.js');
    fs.mkdirSync(paths.sessionsDir(), { recursive: true });
    const at = '2026-12-21T10:00:00.000Z';
    writeJson(paths.sessionIndex(), [
      record('wm', scope().id, {
        title: 'Workspace Master', state: 'error', requestAt: at, lastResult: 'Old answer', lastTurnEndedAt: at,
        stoppedBy: 'user', piFile: 'old-pi.json', copilotSessionId: 'cs-old', taintedBy: ['web'], recoveries: 2,
        contextTokens: 42, compactions: 3, costUsd: 1.5, credits: 12.5, copilotCreditsBefore: 4,
        tokens: 900, inputTokens: 600, outputTokens: 300, cacheReadTokens: 100, cacheWriteTokens: 50,
        skills: ['openspec'], mode: 'normal', approvals: 'all', backend: 'copilot', model: 'copilot/fake-model',
      }),
      record('cm', scope().id, {
        title: 'Change Master · harden-auth', openspec: { change: 'harden-auth', stage: null },
        skills: ['openspec'], backend: 'copilot', model: 'copilot/fake-model',
      }),
      record('sub', scope().id, { kind: 'work', presetId: 'default', parentId: 'wm' }),
      record('hook', scope().id, { kind: 'work', presetId: 'default', hookRun: { hookId: 'h', hookName: 'Hook', sessionId: 'wm' } }),
      record('plain', scope().id, { kind: 'work', presetId: 'default', costUsd: 2, tokens: 300 }),
    ] as never);
    writeJson(paths.sessionMeta('wm'), {
      questions: [{ id: 'q1', question: 'Which?', createdAt: at }],
      secrets: [],
      approvals: [],
      subagents: [{ childId: 'sub', parentId: 'wm', name: 'kid', task: 'x', state: 'done' }],
      queue: [{ id: 'qm', text: 'queued', createdAt: at }],
      inbox: [],
      plan: { goal: { objective: 'Ship it', status: 'active', createdAt: at, updatedAt: at }, todos: [{ id: 't1', content: 'Step', status: 'pending' }] },
      artifacts: [],
      turns: [{ n: 1, durationMs: 5, end: 'done' }],
      attachmentNumbers: { a1: 1 },
    });
    fs.writeFileSync(path.join(paths.sessionsDir(), 'wm.timeline.jsonl'), `${JSON.stringify({ kind: 'user', id: 'u1', at, text: 'Old prompt' })}\n${JSON.stringify({ kind: 'assistant', id: 'a1', at, text: 'Old answer' })}\n`);
    const log: CopilotLog = { opened: [], prompts: [], deleted: [] };
    const host = await makeHost(scope(), log);
    // Open a conversation on the lead and leave its turn running.
    await host.message('wm', 'Old prompt');
    expect(log.opened).toEqual(['cs-old']);
    expect(host.publishArtifact('wm', { title: 'Old report', content: '# Report' }).artifact?.title).toBe('Old report');

    // A listener hears the session's old spend before clearHistory zeroes it.
    const heard: string[] = [];
    host.addRemoveListener((removed, _all, reason) => heard.push(`${removed.id}:${reason}:${removed.costUsd}:${removed.tokens}`));
    const cleared = await host.clearHistory('wm');
    expect(cleared).toMatchObject({ id: 'wm', title: 'Workspace Master', state: 'idle', kind: 'workspace-master', presetId: 'workspace-master', skills: ['openspec'], mode: 'normal', approvals: 'all', backend: 'copilot', model: 'copilot/fake-model', costUsd: 0, tokens: 0 });
    expect(cleared.credits ?? null).toBeNull();
    expect(heard.filter((item) => item.startsWith('wm:'))).toEqual(['wm:cleared:1.5:900']);
    expect(heard).toContain('sub:deleted:0:0');
    expect(heard).toContain('hook:deleted:0:0');
    // An ordinary session's own spend resets too, with the same cleared reason.
    const clearedPlain = await host.clearHistory('plain');
    expect(clearedPlain).toMatchObject({ id: 'plain', state: 'idle', costUsd: 0, tokens: 0 });
    expect(heard.filter((item) => item.startsWith('plain:'))).toEqual(['plain:cleared:2:300']);
    const kept = host.record('wm')!;
    expect(kept.costUsd).toBe(0);
    expect(kept.credits ?? null).toBeNull();
    expect(kept.copilotCreditsBefore ?? null).toBeNull();
    expect(kept.tokens).toBe(0);
    expect(kept.inputTokens).toBe(0);
    expect(kept.outputTokens).toBe(0);
    expect(kept.cacheReadTokens).toBe(0);
    expect(kept.cacheWriteTokens).toBe(0);
    expect(kept.id).toBe('wm');
    expect(kept.scopeId).toBe(scope().id);
    expect(kept.requestAt ?? null).toBeNull();
    expect(kept.lastResult ?? null).toBeNull();
    expect(kept.lastTurnEndedAt ?? null).toBeNull();
    expect(kept.stoppedBy ?? null).toBeNull();
    expect(kept.piFile ?? null).toBeNull();
    expect(kept.copilotSessionId ?? null).toBeNull();
    expect(kept.copilotGreeted).toBe(false);
    expect(kept.taintedBy ?? null).toBeNull();
    expect(kept.recoveries ?? null).toBeNull();
    expect(kept.pendingModel ?? null).toBeNull();
    expect(kept.pendingConfig ?? null).toBeNull();
    expect(kept.contextTokens ?? 0).toBe(0);
    expect(kept.compactions ?? 0).toBe(0);
    // Its thread and conversation-bound meta are empty; published artifacts and attachment numbers stay.
    const chat = host.chat('wm');
    expect(chat.items).toEqual([]);
    expect(chat.metrics).toMatchObject({ contextTokens: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 });
    expect(chat.metrics.credits ?? null).toBeNull();
    expect(chat.questions).toEqual([]);
    expect(chat.approvals).toEqual([]);
    expect(chat.subagents).toEqual([]);
    expect(chat.queue).toEqual([]);
    expect(chat.plan).toEqual({ goal: null, todos: [] });
    const metaFile = JSON.parse(fs.readFileSync(path.join(paths.sessionsDir(), 'wm.meta.json'), 'utf8')) as Record<string, unknown>;
    expect(metaFile).toMatchObject({ turns: [], plan: { goal: null, todos: [] } });
    expect(metaFile.attachmentNumbers).toEqual({ a1: 1 });
    expect(host.artifactsOf('wm').map((item) => item.title)).toEqual(['Old report']);
    // The index still holds the record; its sub-agent and hidden hook run went, and another lead stays.
    const index = JSON.parse(fs.readFileSync(path.join(paths.sessionsDir(), 'index.json'), 'utf8')) as Array<{ id: string }>;
    expect(index.map((item) => item.id)).toContain('wm');
    expect(index.map((item) => item.id)).toContain('plain');
    expect(host.record('sub')).toBeNull();
    expect(host.record('hook')).toBeNull();
    expect(host.record('cm')).not.toBeNull();
    // The live runtime and its Copilot conversation were dropped; the next message opens a fresh one on the same record.
    expect(log.deleted).toContain('cs-old');
    await host.message('wm', 'New prompt');
    expect(log.opened).toEqual(['cs-old', null]);
    expect(log.prompts[1]).toContain('New prompt');
    expect(log.prompts[1]).not.toContain('Old prompt');
    expect(log.prompts[1]).not.toContain('<previous_conversation>');
    // A Change Master's change tag and title stay too, with its own spend reset.
    const cm = await host.clearHistory('cm');
    expect(cm).toMatchObject({ id: 'cm', title: 'Change Master · harden-auth', openspec: { change: 'harden-auth', stage: null }, state: 'idle', costUsd: 0, tokens: 0 });
    await host.dispose();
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
