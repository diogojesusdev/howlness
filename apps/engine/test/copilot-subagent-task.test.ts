import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';
import { handleMcp } from '../src/mcp-artifacts.js';
import { OWN_SUBAGENT_ARGS } from '../src/copilot/host.js';

/**
 * Copilot sessions start sub-agents with howlness's own `task` tool over the engine's MCP endpoint (ADR-0085), so each
 * one is a child session the user can list, stop and write to, and the CLI's built-in `task` is switched off.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('copilot-task-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function rig() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const { TimelineStore } = await import('../src/timeline.js');
  const scope: Scope = { id: 'scope_task', kind: 'folder', label: 'task', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const prompts: string[] = [];
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  const host = new SessionHost({
    hub: new EventHub(),
    timeline: new TimelineStore(),
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      // A turn whose prompt names HOLD stays open until the CLI is told to cancel it.
      reopenSession: async () => {
        let release: (() => void) | null = null;
        let cancelled = false;
        return {
          id: `copilot-${Math.random().toString(36).slice(2, 8)}`,
          currentModelId: () => 'fake-model',
          catalog: () => ({ models: [] }),
          contextSelection: () => ({ contextTier: null, contextOptions: [] }),
          prompt: async (text: string) => {
            prompts.push(text);
            if (text.includes('HOLD')) await new Promise<void>((resolve) => { release = resolve; });
            return { stopReason: cancelled ? 'cancelled' : 'end_turn' };
          },
          cancel: () => { cancelled = true; release?.(); },
          whenIdle: async () => undefined,
          close: () => undefined,
          dispose: () => undefined,
        };
      },
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  const create = async (presetId = 'default') => {
    const created = await host.create({ scope, title: presetId, prompt: 'Hi.', cwd: dataDir, backend: 'copilot', presetId, wait: true });
    await created.settled;
    return created.record.id;
  };
  const children = (parentId: string) => host.records().filter((record) => record.parentId === parentId);
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(check()).toBe(true);
  };
  return { host, create, children, until, prompts };
}

describe('Copilot sub-agents through the MCP task tool', () => {
  it('switches the CLI\'s own sub-agent tools off', () => {
    expect(OWN_SUBAGENT_ARGS[0]).toBe('--excluded-tools');
    expect(OWN_SUBAGENT_ARGS).toEqual(expect.arrayContaining(['task', 'read_agent', 'write_agent', 'list_agents']));
  });

  it('offers task to a preset that may delegate, not to one with a tool list that leaves it out', async () => {
    const { host, create } = await rig();
    expect(host.copilotMcpTools(await create('default')).tools().map((tool) => tool.name)).toContain('task');
    expect(host.copilotMcpTools(await create('read-only')).tools().map((tool) => tool.name)).not.toContain('task');
  }, 30_000);

  it('starts a child session on the parent\'s backend and model, which a Stop ends alone', async () => {
    const { host, create, children, until } = await rig();
    const parentId = await create();
    const mcp = host.copilotMcpTools(parentId);
    const text = await mcp.call('task', { task: 'HOLD and look around', name: 'Look around', background: true });
    expect(String(text)).toContain('started in the background');
    const [child] = children(parentId);
    expect(child).toMatchObject({ parentId, backend: 'copilot', model: host.records().find((record) => record.id === parentId)!.model });
    await until(() => host.chat(parentId).subagents.some((info) => info.childId === child!.id && info.state === 'running'));
    expect(host.chat(parentId).subagents[0]).toMatchObject({ name: 'Look around', state: 'running' });
    await host.abort(child!.id);
    await until(() => host.chat(parentId).subagents[0]?.state !== 'running');
    expect(host.records().find((record) => record.id === child!.id)?.state).toBe('interrupted');
    expect(host.records().find((record) => record.id === parentId)?.state).not.toBe('interrupted');
  }, 30_000);

  it('queues a message the user writes to a running child', async () => {
    const { host, create, children, until } = await rig();
    const parentId = await create();
    await host.copilotMcpTools(parentId).call('task', { task: 'HOLD it', background: true });
    const [child] = children(parentId);
    await until(() => host.chat(parentId).subagents[0]?.state === 'running');
    const sent = await host.message(child!.id, 'Also check the tests', [], { mode: 'queue' });
    expect(sent.queued).toBe(true);
    expect(host.chat(child!.id).queue.map((item) => item.text)).toEqual(['Also check the tests']);
    await host.abort(child!.id);
  }, 30_000);

  it('stops a waiting task call, and its child, when the turn of the parent is stopped', async () => {
    const { host, create, children, until } = await rig();
    const parentId = await create();
    const call = host.copilotMcpTools(parentId).call('task', { task: 'HOLD for a long time', name: 'Long job' });
    await until(() => children(parentId).length === 1 && host.chat(parentId).subagents[0]?.state === 'running');
    await host.abort(parentId);
    const answer = String(await call);
    expect(answer).toContain('stopped');
    expect(host.records().find((record) => record.id === children(parentId)[0]!.id)?.state).toBe('interrupted');
  }, 30_000);

  it('stops a waiting task call when the request is dropped', async () => {
    const { host, create, children, until } = await rig();
    const parentId = await create();
    const dropped = new AbortController();
    const reply = handleMcp({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'task', arguments: { task: 'HOLD until dropped' } } }, host.copilotMcpTools(parentId), dropped.signal);
    await until(() => children(parentId).length === 1 && host.chat(parentId).subagents[0]?.state === 'running');
    dropped.abort();
    expect(JSON.stringify(await reply)).toContain('stopped');
    expect(host.records().find((record) => record.id === children(parentId)[0]!.id)?.state).toBe('interrupted');
  }, 30_000);
});
