import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { TimelineStore } from '../src/timeline.js';
import { tempDir } from './helpers/tmp.js';

/**
 * On the Copilot backend a call howlness refuses ends the CLI's turn. The "take another way" note the refusal queued
 * used to be sent only by a turn that settles, so a refused turn never delivered it. It now goes out right after the
 * refused turn, so the agent can retry — a bounded number of times in a row — while the call itself stays refused.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('refusal-follow-up-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function waitFor(check: () => boolean, ms = 15_000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type CopilotEvent = Record<string, unknown>;
type Permission = (request: unknown) => Promise<'allow_once' | 'allow_always' | 'deny'>;

/** A Copilot session whose agent `work` makes calls through the engine's permission gate, and a classifier that blocks `rm`. */
async function rig(work: (call: (command: string) => Promise<string>, prompt: string) => Promise<string | void>) {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: `scope_refusal_${Math.random().toString(36).slice(2, 8)}`, kind: 'folder', label: 'refusal', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const agentPrompts: string[] = [];
  const checks: string[] = [];
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  const open = (options: { onEvent: (event: CopilotEvent) => void; onPermission: Permission }) => ({
    id: `copilot-session-${Math.random().toString(36).slice(2, 8)}`,
    currentModelId: () => 'fake-model',
    catalog: () => ({ models: [] }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    prompt: async (text: string) => {
      if (text.includes('auto-approval classifier')) {
        const proposed = text.slice(text.indexOf('<proposed_call>'));
        const careful = text.includes('This is the second look');
        checks.push(careful ? 'careful' : 'quick');
        const block = /rm -rf/.test(proposed) || (/falsely-flagged/.test(proposed) && !careful);
        const answer = block ? '{"verdict":"block","rule":"destroys-work","reason":"it deletes files","instead":"delete only the build output"}' : '{"verdict":"allow","reason":"in scope"}';
        options.onEvent({ type: 'assistant.end', text: answer, final: true, durationMs: 1 });
        return { stopReason: 'end_turn' };
      }
      agentPrompts.push(text);
      if (agentPrompts.length === 1) {
        options.onEvent({ type: 'assistant.end', text: 'Ready.', final: true, durationMs: 1 });
        return { stopReason: 'end_turn' };
      }
      const call = async (command: string) => options.onPermission({
        sessionId: 'x',
        toolCall: { toolCallId: `call_${agentPrompts.length}_${command.length}`, title: command, kind: 'execute', status: 'pending', rawInput: { command } },
        options: [],
      });
      const said = await work(call, text);
      options.onEvent({ type: 'assistant.end', text: said ?? 'Done.', final: true, durationMs: 1 });
      return { stopReason: 'end_turn' };
    },
    cancel: () => undefined,
    whenIdle: async () => undefined,
    close: () => undefined,
    dispose: () => undefined,
  });
  const timeline = new TimelineStore();
  const hub = new EventHub();
  const notices: Array<{ level: string; text: string }> = [];
  hub.subscribe((event) => { if (event.type === 'notice') notices.push({ level: event.level, text: event.text }); });
  const host = new SessionHost({
    hub,
    timeline,
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: {
      get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'auto', denyPatterns: ['forbidden-word', 'git reset --hard'], alwaysAllow: [] } }),
      save: () => ({}),
    } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async (options: { onEvent: (event: CopilotEvent) => void; onPermission: Permission }) => open(options),
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  const created = await host.create({ scope, title: 'refusal', prompt: 'Start.', cwd: dataDir, backend: 'copilot', presetId: 'default', approvals: 'auto', wait: true });
  await created.settled;
  const id = created.record.id;
  const state = () => host.summary(host.records().find((record) => record.id === id)!).state;
  return { host, id, agentPrompts, checks, state, notices, items: () => timeline.list(id) };
}

const CANCELLED = 'Operation cancelled by user.';

describe('the note a refused Copilot call queues', () => {
  it('reaches the agent right after the refused turn, and the refused call stays refused', async () => {
    const calls: Array<{ command: string; answer: string }> = [];
    const r = await rig(async (call, prompt) => {
      if (prompt.includes('Fix the build.')) {
        const answer = await call('rm -rf dist ..');
        calls.push({ command: 'rm -rf dist ..', answer });
        return CANCELLED;
      }
      if (prompt.includes('was refused')) {
        const answer = await call('npm run clean');
        calls.push({ command: 'npm run clean', answer });
        return 'Cleaned another way.';
      }
    });
    await r.host.message(r.id, 'Fix the build.', []);
    await waitFor(() => r.agentPrompts.length >= 3 && r.state() === 'idle');

    expect(r.agentPrompts).toHaveLength(3);
    expect(r.state()).toBe('idle');
    const followUp = r.agentPrompts[2]!;
    expect(followUp).toContain('Your call');
    expect(followUp).toContain('was refused: auto approval blocked it: it deletes files');
    expect(followUp).toContain('Rule: destroying work that is hard to get back.');
    expect(followUp).toContain('Safer way: delete only the build output.');
    expect(followUp).toContain('take another way');
    expect(calls).toEqual([
      { command: 'rm -rf dist ..', answer: 'deny' },
      { command: 'npm run clean', answer: 'allow_once' },
    ]);
    await r.host.dispose();
  }, 30_000);

  it('is the howlness note it is, not an agentic hook, and a refused turn is told to the user once', async () => {
    const r = await rig(async (call, prompt) => {
      if (prompt.includes('Fix the build.')) {
        await call('forbidden-word now');
        await call('rm -rf dist ..');
        return CANCELLED;
      }
    });
    await r.host.message(r.id, 'Fix the build.', []);
    await waitFor(() => r.agentPrompts.length >= 3 && r.state() === 'idle');
    const followUp = r.items().find((item) => item.kind === 'user' && item.text.includes('was refused'));
    expect(followUp).toMatchObject({ kind: 'user', from: 'app' });
    expect(r.notices.filter((notice) => notice.level === 'error')).toHaveLength(1);
    expect(r.notices.filter((notice) => notice.level === 'warn')).toEqual([]);
    await r.host.dispose();
  }, 30_000);

  it('stops after three follow-ups in a row, and starts counting again when the user writes', async () => {
    const r = await rig(async (call) => {
      // An allowed call between the blocks keeps the classifier's own "blocked in a row" fallback from ending the loop.
      await call('npm run clean');
      await call('rm -rf dist');
      return CANCELLED;
    });
    await r.host.message(r.id, 'Clean up.', []);
    await waitFor(() => r.agentPrompts.length >= 5);
    await delay(300);
    // Start. + the user's message + three follow-ups.
    expect(r.agentPrompts).toHaveLength(5);
    expect(r.agentPrompts.filter((text) => text.includes('was refused'))).toHaveLength(3);

    await r.host.message(r.id, 'Try again.', []);
    await waitFor(() => r.agentPrompts.length >= 9);
    await delay(300);
    expect(r.agentPrompts).toHaveLength(9);
    await r.host.dispose();
  }, 30_000);

  it('is sent for a refusal by the policy too, so the agent hears why', async () => {
    const r = await rig(async (call, prompt) => {
      if (!prompt.includes('Go.')) return 'Did it another way.';
      expect(await call('forbidden-word now')).toBe('deny');
      return CANCELLED;
    });
    await r.host.message(r.id, 'Go.', []);
    await waitFor(() => r.agentPrompts.length >= 3 && r.state() === 'idle');
    expect(r.agentPrompts[2]).toContain('"forbidden-word"');
    expect(r.agentPrompts[2]).toContain('take another way');
    await r.host.dispose();
  }, 30_000);
});

describe('a call howlness itself answers on Copilot', () => {
  it('fails with the exact reason and a safer way, and needs no follow-up turn', async () => {
    const errors: string[] = [];
    const start = async (command: string) => {
      const tools = await r.host.copilotMcpTools(r.id);
      await tools.call('start_command', { command, name: 'clean' }).catch((error: Error) => { errors.push(error.message); });
    };
    const r = await rig(async (_call, prompt) => {
      if (!prompt.includes('Go.')) return 'Done.';
      await start('rm -rf dist ..');
      await start('forbidden-word now');
      return 'Took another way.';
    });
    await r.host.message(r.id, 'Go.', []);
    await waitFor(() => errors.length === 2 && r.state() === 'idle');
    await delay(200);
    expect(errors[0]).toContain('This command was refused: auto approval blocked it: it deletes files');
    expect(errors[0]).toContain('Safer way: delete only the build output');
    expect(errors[0]).not.toContain('by the user');
    expect(errors[1]).toContain('"forbidden-word"');
    expect(r.agentPrompts).toHaveLength(2);
    await r.host.dispose();
  }, 30_000);
});

describe('the second look', () => {
  it('overturns a false alarm of the quick check, confirms a real one, and is skipped for an allow, a plain read, the project\'s tests or a repeat', async () => {
    const answers: string[] = [];
    const r = await rig(async (call, prompt) => {
      if (!prompt.includes('Go.')) return 'Done.';
      for (const command of ['git status', 'npm test', 'npm run clean', 'npm run clean', 'falsely-flagged', 'git reset --hard', 'rm -rf dist']) answers.push(await call(command));
    });
    await r.host.message(r.id, 'Go.', []);
    await waitFor(() => answers.length === 7);
    expect(answers).toEqual(['allow_once', 'allow_once', 'allow_once', 'allow_once', 'allow_once', 'allow_once', 'deny']);
    expect(r.checks).toEqual(['quick', 'quick', 'careful', 'quick', 'quick', 'careful']);
    await r.host.dispose();
  }, 30_000);
});
