import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { deepSeekKey } from '../src/config.js';
import { tempDir } from './helpers/tmp.js';

/**
 * The Copilot CLI takes no system prompt from us, so the harness instructions travel with a prompt:
 * the first one, and the first one after the CLI compacts the conversation. Never on any other turn.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('prompt-delivery-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('Copilot prompt delivery', () => {
  it('sends the instructions first and again after a compaction', async () => {
    const { SessionHost } = await import('../src/sessions.js');
    const { EventHub } = await import('../src/ws.js');
    const scope: Scope = { id: 'scope_delivery', kind: 'folder', label: 'delivery', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const prompts: string[] = [];
    let emit: (event: unknown) => void = () => undefined;
    const fakeSession = {
      id: 'copilot-session-2',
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
          emit = options.onEvent;
          return fakeSession;
        },
        closeSession: async () => undefined,
        deleteSession: async () => undefined,
      } as never,
      attachments: { textOf: async () => null } as never,
      secrets: { names: () => [] } as never,
    });

    const created = await host.create({ scope, title: 'delivery', prompt: 'One.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    await created.settled;
    expect(prompts[0]).toContain('<harness_instructions>');
    expect(prompts[0]).toContain('How to work:');
    // Normal mode's asking block reaches the Copilot backend through the same prompt, once per turn.
    expect(prompts[0]).toContain('Session mode: NORMAL');
    expect(prompts[0].slice(0, prompts[0].indexOf('Session mode: NORMAL'))).not.toContain('ask_user');

    await host.message(created.record.id, 'Two.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(prompts[1]).not.toContain('<harness_instructions>');

    emit({ type: 'compaction' });
    await host.message(created.record.id, 'Three.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(prompts[2]).toContain('<harness_instructions>');
    expect(prompts[2]).toMatch(/Three\.$/);

    await host.message(created.record.id, 'Four.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(prompts[3]).not.toContain('<harness_instructions>');

    // A run nobody watches (a hook's, a runbook's) never gets the asking block.
    const before = prompts.length;
    const quiet = await host.create({ scope, title: 'quiet', prompt: 'Run.', cwd: dataDir, backend: 'copilot', presetId: 'default', kind: 'temporary', wait: true });
    await quiet.settled;
    expect(prompts.length).toBeGreaterThan(before);
    expect(prompts[before]).not.toContain('Session mode');

    // The same session reaches howlness's session tools (not the blocking or UI-bound ones) over MCP.
    const mcp = host.copilotMcpTools(created.record.id);
    const names = mcp.tools().map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['publish_artifact', 'start_session', 'message_session', 'list_sessions', 'configure_session']));
    // ...and to the keyless web tools, which refuse local addresses (nothing is fetched here).
    expect(names).toEqual(expect.arrayContaining(['web_search', 'web_fetch']));
    expect(await mcp.call('web_fetch', { url: 'http://127.0.0.1:8787/api/sessions' })).toMatch(/not a public website/);
    expect(names).not.toContain('ask_user');
    expect(names).not.toContain('wait_for_session');
    // The line names what this machine can run: OpenRouter always, Copilot because its models are cached here, and
    // DeepSeek only when a key is set (a CI runner has none, a developer machine usually has one).
    expect(await mcp.call('list_sessions', {})).toContain(`Backends: openrouter${deepSeekKey() ? ', deepseek' : ''}, copilot`);
    await expect(mcp.call('ask_user', {})).rejects.toThrow(/Unknown tool/);
  }, 30_000);
});
