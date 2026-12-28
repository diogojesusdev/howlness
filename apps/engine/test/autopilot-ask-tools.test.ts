import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

/**
 * Autopilot has no ask-card tools (ADR-0052) on either backend, and switching mode on a live
 * session puts that in force from the next prompt.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('autopilot-ask-tools-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const waitFor = async (check: () => boolean, timeoutMs = 20_000) => {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out waiting for the turn.');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

async function copilotHost() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: 'scope_autopilot', kind: 'folder', label: 'autopilot', path: dataDir, addedAt: '2026-12-26T00:00:00Z' };
  const prompts: string[] = [];
  const reopenCalls: Array<{ sessionId?: string | null; onQuestion?: (request: unknown) => Promise<unknown> }> = [];
  const closed: string[] = [];
  let nextId = 0;
  let failNext = false;
  let hostRef: { records: () => Array<{ id: string }>; copilotMcpTools: (id: string) => { call: (name: string, args: unknown) => Promise<string> } } | null = null;
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  const host = new SessionHost({
    hub: new EventHub(),
    engineUrl: () => 'http://127.0.0.1:1',
    timeline: { append: () => undefined, list: () => [], replace: () => undefined, read: () => [], remove: () => undefined } as never,
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => ({ questions: true }),
      cachedModels: () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async (options: { sessionId?: string | null; onEvent: (event: unknown) => void; onQuestion?: (request: unknown) => Promise<unknown> }) => {
        reopenCalls.push(options);
        if (failNext) {
          failNext = false;
          throw new Error('CLI refused the new session');
        }
        const id = `copilot-session-${++nextId}`;
        return {
          id,
          currentModelId: () => 'fake-model',
          catalog: () => ({ models: [model] }),
          contextSelection: () => ({ contextTier: null, contextOptions: [] }),
          prompt: async (text: string) => {
            prompts.push(text);
            const current = hostRef?.records().at(-1);
            if (hostRef && current) await hostRef.copilotMcpTools(current.id).call('suggest_next_steps', { steps: [] });
            return { stopReason: 'end_turn' };
          },
          cancel: () => undefined,
          whenIdle: async () => undefined,
          close: () => undefined,
          dispose: () => undefined,
        };
      },
      closeSession: async (id: string) => {
        closed.push(id);
      },
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  hostRef = host;
  return {
    host,
    scope,
    prompts,
    reopenCalls,
    closed,
    model,
    failNextReopen: () => {
      failNext = true;
    },
  };
}

describe('autopilot ask-card tools', () => {
  it('gives a Copilot autopilot session no capability card and declines its ask cards', async () => {
    const { host, scope, prompts, reopenCalls } = await copilotHost();
    const created = await host.create({ scope, title: 'auto', prompt: 'One.', cwd: dataDir, backend: 'copilot', presetId: 'default', mode: 'autopilot', wait: true });
    await created.settled;
    const id = created.record.id;
    expect(prompts[0]).toContain('Session mode: AUTOPILOT');
    expect(prompts[0]).toContain('say in your reply which setting is needed');
    expect(prompts[0]).not.toContain('call request_capability');
    const names = host.copilotMcpTools(id).tools().map((tool) => tool.name);
    expect(names).toContain('list_capabilities');
    expect(names).not.toContain('request_capability');
    expect(names).not.toContain('ask_user');
    expect(names).not.toContain('ask_user_secret');
    await expect(host.copilotMcpTools(id).call('request_capability', {})).rejects.toThrow(/Unknown tool/);
    expect(host.chat(id).capabilities.questions).toBe(false);
    const onQuestion = reopenCalls[0].onQuestion!;
    await expect(onQuestion({})).resolves.toEqual({ action: 'decline' });
  }, 30_000);

  it('drops and restores Copilot ask cards when the live session switches mode', async () => {
    const { host, scope, prompts, reopenCalls, closed } = await copilotHost();
    const created = await host.create({ scope, title: 'switch', prompt: 'One.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    await created.settled;
    const id = created.record.id;
    expect(prompts[0]).toContain('call request_capability');
    expect(host.copilotMcpTools(id).tools().map((tool) => tool.name)).toContain('request_capability');
    expect(host.chat(id).capabilities.questions).toBe(true);

    await host.configure(id, { mode: 'autopilot' });
    await host.message(id, 'Two.');
    await waitFor(() => prompts.length >= 2);
    expect(closed).toContain('copilot-session-1');
    expect(reopenCalls.length).toBe(2);
    expect(prompts[1]).toContain('<harness_instructions>');
    expect(prompts[1]).toContain('Session mode: AUTOPILOT');
    expect(prompts[1]).toContain('say in your reply which setting is needed');
    expect(prompts[1]).not.toContain('call request_capability');
    expect(host.copilotMcpTools(id).tools().map((tool) => tool.name)).not.toContain('request_capability');
    expect(host.chat(id).capabilities.questions).toBe(false);
    await expect(reopenCalls[1].onQuestion!({})).resolves.toEqual({ action: 'decline' });

    await host.configure(id, { mode: 'normal' });
    await host.message(id, 'Three.');
    await waitFor(() => prompts.length >= 3);
    expect(closed).toContain('copilot-session-2');
    expect(reopenCalls.length).toBe(3);
    expect(prompts[2]).toContain('<harness_instructions>');
    expect(prompts[2]).toContain('Session mode: NORMAL');
    expect(prompts[2]).toContain('call request_capability');
    expect(host.copilotMcpTools(id).tools().map((tool) => tool.name)).toContain('request_capability');
    expect(host.chat(id).capabilities.questions).toBe(true);
  }, 30_000);

  it('keeps the old mode and says so when the Copilot CLI cannot reopen for a mode switch', async () => {
    const { host, scope, prompts, reopenCalls, failNextReopen } = await copilotHost();
    const created = await host.create({ scope, title: 'refused', prompt: 'One.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    await created.settled;
    const id = created.record.id;
    await host.configure(id, { mode: 'autopilot' });
    failNextReopen();
    await host.message(id, 'Two.');
    await waitFor(() => prompts.length >= 2);
    expect(host.summary(created.record).mode).toBe('normal');
    expect(reopenCalls.length).toBe(3); // the failed autopilot reconnect, then the restored normal one
    expect(prompts[1]).toContain('Session mode: NORMAL');
    expect(prompts[1]).toContain('call request_capability');
    expect(host.copilotMcpTools(id).tools().map((tool) => tool.name)).toContain('request_capability');
  }, 30_000);
});
