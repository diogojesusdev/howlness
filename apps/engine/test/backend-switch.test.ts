import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelInfo, Scope, TimelineItem } from '@howlness/protocol';
import { paths } from '../src/paths.js';
import { writeJson } from '../src/store.js';
import { tempDir } from './helpers/tmp.js';

/**
 * Moving an open session to the other backend, in place: the id, the transcript, the plan and the totals stay, only the
 * runtime changes. What the target runtime never saw is carried by a recap in its first prompt, and both backends'
 * resume pointers are dropped so a half-matching conversation is never resumed.
 */
let dataDir = '';
let previous: string | undefined;
const SCOPE_ID = 'scope_switch';
const AT = '2026-12-17T10:00:00.000Z';

beforeAll(() => {
  dataDir = tempDir('backend-switch-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const model = (provider: string, id: string, contextWindow: number, thinkingLevels: string[] = []): ModelInfo => ({
  provider, id, name: id, contextWindow, maxTokens: null, reasoning: thinkingLevels.length > 0, thinkingLevels, pricing: null,
});
// Copilot offers no `high`: a switch has to clamp the effort to what the target model takes.
const COPILOT_MODELS = [model('copilot', 'model-a', 1_000, ['low', 'medium']), model('copilot', 'model-b', 2_000, ['low', 'medium', 'high'])];
const PI_MODELS = [model('mock', 'mock-coder', 4_000), model('mock', 'mock-alt', 8_000, ['low', 'high'])];
const refOf = (entry: ModelInfo) => `${entry.provider}/${entry.id}`;

const record = (over: Record<string, unknown>) => ({
  id: 's1',
  scopeId: SCOPE_ID,
  kind: 'work',
  state: 'idle',
  cwd: dataDir,
  presetId: 'default',
  thinking: 'medium',
  skills: [],
  mode: 'normal',
  createdAt: AT,
  updatedAt: AT,
  costUsd: 1.25,
  tokens: 900,
  inputTokens: 600,
  outputTokens: 300,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  contextWindow: 1_000,
  contextTokens: 0,
  compactions: 2,
  ...over,
});

/** A SessionHost over both backends, with records and a thread seeded the way a restart leaves them. */
async function harness(options: {
  records: Array<Record<string, unknown>>;
  settings?: Record<string, unknown>;
  items?: TimelineItem[];
} = { records: [] }) {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: SCOPE_ID, kind: 'folder', label: 'switch', path: dataDir, addedAt: AT };
  writeJson(paths.sessionIndex(), options.records as never);
  const threads = new Map<string, TimelineItem[]>();
  threads.set('s1', [...(options.items ?? [])]);
  const appended: TimelineItem[] = [];
  const prompts: string[] = [];
  let release: (() => void) | null = null;
  const settings: Record<string, unknown> = {
    backend: options.settings?.backend ?? 'openrouter',
    defaultPresetId: null,
    defaultModel: null,
    defaultThinking: 'medium',
    approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] },
    allowedModels: {},
    lastUsed: {},
    ...options.settings,
  };
  const fakeSession = {
    id: 'copilot-session-1',
    currentModelId: () => 'model-a',
    catalog: () => ({ models: COPILOT_MODELS, currentModelId: 'model-a' }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    setModel: async () => undefined,
    setContextTier: async () => undefined,
    setEffort: async () => undefined,
    prompt: (text: string) => {
      prompts.push(text);
      return new Promise((resolve) => { release = () => resolve({ stopReason: 'end_turn' }); });
    },
    cancel: () => release?.(),
    whenIdle: async () => undefined,
    close: () => undefined,
    dispose: () => undefined,
  };
  const timeline = {
    append: (id: string, item: TimelineItem) => {
      threads.set(id, [...(threads.get(id) ?? []), item]);
      appended.push(item);
    },
    list: (id: string) => threads.get(id) ?? [],
    read: (id: string) => threads.get(id) ?? [],
    replace: () => undefined,
    remove: () => undefined,
    removeItem: () => false,
  };
  const host = new SessionHost({
    hub: new EventHub(),
    timeline: timeline as never,
    scopes: { get: (id: string) => (id === SCOPE_ID ? scope : null) } as never,
    settings: {
      get: () => settings,
      save: (patch: Record<string, unknown>) => {
        Object.assign(settings, patch);
        return settings;
      },
    } as never,
    models: {
      runtime: {},
      whenReady: async () => undefined,
      list: async () => PI_MODELS,
      cached: () => PI_MODELS,
      find: (reference: string | null | undefined) => PI_MODELS.find((entry) => refOf(entry) === reference) ?? null,
      defaultModelReference: () => refOf(PI_MODELS[0]!),
    } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => COPILOT_MODELS,
      listModels: async () => COPILOT_MODELS,
      findModel: (reference: string | null | undefined) => COPILOT_MODELS.find((entry) => refOf(entry) === reference) ?? null,
      defaultModelReference: () => refOf(COPILOT_MODELS[0]!),
      reopenSession: async () => fakeSession,
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  return { host, appended, prompts, release: () => release?.(), settings };
}

const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as { message?: string }).message ?? String(error);
  }
  throw new Error('the call was expected to be refused');
};

describe('what cannot move to another backend', () => {
  it('refuses a session that is part of something else: a sub-agent, a temporary one, a hook run', async () => {
    const { host } = await harness({
      records: [
        record({ id: 's1', parentId: 'parent' }),
        record({ id: 's2', kind: 'temporary', temporary: true }),
        record({ id: 's3', hookRun: { hookId: 'h', hookName: 'Hook', sessionId: 'lead' } }),
      ],
    });
    expect(await refusal(host.switchBackend('s1', { backend: 'copilot' }))).toMatch(/sub-agent/i);
    expect(await refusal(host.switchBackend('s2', { backend: 'copilot' }))).toMatch(/temporary/i);
    expect(await refusal(host.switchBackend('s3', { backend: 'copilot' }))).toMatch(/hook/i);
    await host.dispose();
  });

  it('refuses the backend it already runs on, an unknown model, and a folder that is gone', async () => {
    const { host } = await harness({
      records: [
        record({ id: 's1', backend: 'openrouter', model: 'mock/mock-alt' }),
        record({ id: 's2', backend: 'openrouter', model: 'mock/mock-alt' }),
        record({ id: 's3', backend: 'openrouter', model: 'mock/mock-alt', cwd: `${dataDir}-gone` }),
      ],
    });
    expect(await refusal(host.switchBackend('s1', { backend: 'openrouter' }))).toMatch(/already runs on/i);
    expect(await refusal(host.switchBackend('s2', { backend: 'copilot', model: 'copilot/nope' }))).toMatch(/unknown Copilot model/i);
    expect(await refusal(host.switchBackend('s3', { backend: 'copilot' }))).toMatch(/folder of this session is gone/i);
    await host.dispose();
  });

  it('refuses while a turn is running, and says to stop it first', async () => {
    const { host } = await harness({ records: [record({ id: 's1', backend: 'copilot', model: 'copilot/model-a' })] });
    await host.message('s1', 'Work on it.');
    expect(host.summary(host.record('s1')!).state).toBe('running');
    expect(await refusal(host.switchBackend('s1', { backend: 'openrouter' }))).toMatch(/Stop the running turn/i);
    await host.dispose();
  });
});

describe('moving a session to the other backend', () => {
  it('moves a review too, keeping its kind and review link', async () => {
    const { host } = await harness({
      records: [record({ id: 's4', kind: 'review', reviewId: 'rev_1', backend: 'openrouter', model: 'mock/mock-alt' })],
    });
    const result = await host.switchBackend('s4', { backend: 'copilot' });
    expect(result.session).toMatchObject({ id: 's4', kind: 'review', reviewId: 'rev_1', backend: 'copilot', model: 'copilot/model-a' });
    expect(host.record('s4')).toMatchObject({ kind: 'review', reviewId: 'rev_1', backend: 'copilot', model: 'copilot/model-a' });
    await host.dispose();
  });

  it('keeps the id, the thread and the totals, and takes the target backend`s model and effort', async () => {
    const { host, appended, settings } = await harness({
      records: [record({
        id: 's1', backend: 'copilot', model: 'copilot/model-a', thinking: 'max',
        piFile: 'old-pi.json', copilotSessionId: 'copilot-session-old', copilotGreeted: true,
        pendingModel: 'copilot/model-b', pendingConfig: ['mode'], pendingSince: AT,
      })],
      settings: {
        lastUsed: {
          openrouter: { model: 'mock/mock-alt', thinking: 'high', contextLimit: 8_000, contextTier: null },
        },
      },
    });

    const result = await host.switchBackend('s1', { backend: 'openrouter' });
    expect(result.session.id).toBe('s1');
    expect(result.model).toBe('mock/mock-alt');
    expect(result.previous).toEqual({ backend: 'copilot', model: 'copilot/model-a' });

    const moved = host.record('s1')!;
    expect(moved).toMatchObject({
      id: 's1',
      backend: 'openrouter',
      model: 'mock/mock-alt',
      // The target model offers low and high only: max is clamped down to one it takes.
      thinking: 'high',
      contextLimit: 8_000,
      contextTier: null,
      costUsd: 1.25,
      tokens: 900,
      compactions: 2,
      // A pick waiting for the next turn belonged to the backend it was picked on.
      pendingModel: null,
      pendingConfig: null,
      pendingSince: null,
      // Neither backend's resume pointer survives: each names a conversation that no longer matches this chat.
      piFile: null,
      copilotSessionId: null,
      copilotGreeted: false,
      copilotRecap: true,
      copilotRecapReason: 'switch',
      piRecap: true,
    });
    expect(host.summary(moved).model).toBe('mock/mock-alt');
    expect(host.summary(moved).backend).toBe('openrouter');
    // The thread says what happened, in one line.
    expect(appended.map((item) => (item.kind === 'note' ? item.text : '')))
      .toContain('Switched from GitHub Copilot CLI to OpenRouter (PI) · mock/mock-alt');
    // The target backend's last used choice is this session's now.
    expect(settings.lastUsed).toMatchObject({ openrouter: { model: 'mock/mock-alt', thinking: 'high', contextLimit: 8_000, contextTier: null } });
    await host.dispose();
  });

  it('moves a PI session to the Copilot CLI and primes its first prompt with the chat it never saw', async () => {
    const { host, prompts } = await harness({
      records: [record({ id: 's1', backend: 'openrouter', model: 'mock/mock-alt', thinking: 'high', piFile: 'pi-old.json' })],
      items: [
        { kind: 'user', id: 'u1', at: AT, text: 'Add a retry to the uploader' },
        { kind: 'assistant', id: 'a1', at: AT, text: 'The retry is in place; the tests still need a flaky-network case.' },
      ],
      settings: {
        lastUsed: { copilot: { model: 'copilot/model-b', thinking: 'low', contextLimit: null, contextTier: 'long_context' } },
      },
    });

    const result = await host.switchBackend('s1', { backend: 'copilot', model: 'copilot/model-a' });
    expect(result.model).toBe('copilot/model-a');
    const moved = host.record('s1')!;
    expect(moved).toMatchObject({
      backend: 'copilot',
      model: 'copilot/model-a',
      // Copilot counts context tiers, not token caps: the other backend's field is cleared.
      contextLimit: null,
      contextTier: 'long_context',
      piFile: null,
      copilotSessionId: null,
      copilotGreeted: false,
      copilotRecap: true,
      piRecap: true,
    });

    // Its next turn runs on the CLI, which has neither the harness instructions nor the chat: both come with this prompt.
    await host.message('s1', 'Go on.');
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('<previous_conversation>');
    expect(prompts[0]).toContain('This session was moved here from another backend');
    expect(prompts[0]).toContain('Add a retry to the uploader');
    expect(prompts[0]!.indexOf('<previous_conversation>')).toBeLessThan(prompts[0]!.indexOf('Go on.'));
    // Both flags are spent: the recap travels once, with the turn that needed it.
    expect(host.record('s1')).toMatchObject({ copilotGreeted: true, copilotRecap: false, piRecap: true });
    await host.dispose();
  });
});

describe('moving a lead to the other backend', () => {
  it('moves the Workspace Master and the Change Master in place, and on the Copilot CLI they stay leads with their own instructions and tools', async () => {
    const { host, prompts } = await harness({
      records: [
        record({ id: 's1', kind: 'workspace-master', presetId: 'workspace-master', backend: 'openrouter', model: 'mock/mock-alt' }),
        record({ id: 's2', kind: 'workspace-master', presetId: 'workspace-master', backend: 'openrouter', model: 'mock/mock-alt', openspec: { change: 'add-x', stage: null } }),
      ],
      items: [{ kind: 'user', id: 'u1', at: AT, text: 'Where does add-x stand?' }],
    });
    // The engine's OpenSpec feature contributes the lead's own instruction through a prompt contributor; the switch
    // must not drop it on the target backend.
    host.addPromptContributor(({ record: current }) => (current.kind === 'workspace-master' ? 'LEAD-INSTRUCTION-FOR-' + current.id : null));

    const moved = await host.switchBackend('s1', { backend: 'copilot' });
    expect(moved.session.id).toBe('s1');
    expect(host.record('s1')).toMatchObject({
      kind: 'workspace-master',
      presetId: 'workspace-master',
      backend: 'copilot',
      model: 'copilot/model-a',
      piFile: null,
      copilotSessionId: null,
      copilotGreeted: false,
      copilotRecap: true,
    });
    // A Change Master moves the same way and keeps its change.
    await host.switchBackend('s2', { backend: 'copilot' });
    expect(host.record('s2')).toMatchObject({ kind: 'workspace-master', presetId: 'workspace-master', backend: 'copilot', openspec: { change: 'add-x', stage: null } });
    expect(host.summary(host.record('s2')!).backend).toBe('copilot');

    // Its first turn on the CLI gets the lead harness block (lead working principles, the Workspace Master preset, the lead's
    // own instruction) and the recap of the chat it never saw.
    await host.message('s1', 'What is going on?');
    expect(prompts).toHaveLength(1);
    const first = prompts[0]!;
    expect(first).toContain('<harness_instructions>');
    expect(first).toContain('Delegate the change, do not make it');
    expect(first).toContain('You coordinate the sessions of this repo or folder');
    expect(first).toContain('LEAD-INSTRUCTION-FOR-s1');
    expect(first).toContain('<previous_conversation>');
    expect(first).toContain('Where does add-x stand?');
    expect(host.record('s1')).toMatchObject({ copilotGreeted: true, copilotRecap: false });

    // A lead on the CLI reaches its lead tools over the engine's MCP endpoint: the Workspace Master messages Change Masters,
    // the Change Master messages its Workspace Master; both delegate, run stages and read sessions.
    // A lead on the CLI reaches howlness's session tools over the engine's MCP endpoint, as it does on PI: delegation
    // and the session management a Workspace Master leads with. The OpenSpec feature's own tools (openspec_status,
    // openspec_run_stage, message_change_master, message_workspace_master) come from the same tool host, which the switch
    // leaves alone; this unit host has no OpenSpec feature registered, so they are not listed here.
    const workspaceMasterTools = host.copilotMcpTools('s1').tools().map((tool) => tool.name);
    expect(workspaceMasterTools).toEqual(expect.arrayContaining([
      'start_session', 'message_session', 'list_sessions', 'read_session', 'watch_session', 'configure_session',
      'rename_session', 'archive_sessions', 'link_sessions', 'suggest_next_steps',
    ]));
    expect(workspaceMasterTools).not.toContain('ask_user');
    expect(host.copilotMcpTools('s2').tools().map((tool) => tool.name)).toEqual(expect.arrayContaining(['start_session', 'message_session']));
    // The Copilot MCP bridge reuses the engine's own tool descriptions, so it carries the verbatim hand-off rule too.
    for (const name of ['start_session', 'message_session']) {
      const description = host.copilotMcpTools('s1').tools().find((tool) => tool.name === name)?.description ?? '';
      expect(description, name).toContain('verbatim');
      expect(description, name).toContain('quoted and attributed');
      expect(description, name).toContain('cannot see');
    }
    await host.dispose();
  });
});
