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

async function rig(options: { models?: { id: string; name: string }[]; settings?: Record<string, unknown>; piModels?: unknown[] } = {}) {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const { TimelineStore } = await import('../src/timeline.js');
  const scope: Scope = { id: 'scope_task', kind: 'folder', label: 'task', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const prompts: string[] = [];
  const makeModel = (id: string, name: string) => ({ provider: 'copilot', id, name, contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null });
  const models = (options.models ?? [{ id: 'fake-model', name: 'Fake' }]).map((entry) => makeModel(entry.id, entry.name));
  const settings: Record<string, unknown> = {
    backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium',
    approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] },
    ...options.settings,
  };
  const host = new SessionHost({
    hub: new EventHub(),
    timeline: new TimelineStore(),
    scopes: { get: (id: string) => (id === scope.id ? scope : null), ensureCwd: async () => dataDir } as never,
    settings: { get: () => settings, save: () => ({}) } as never,
    models: { cached: () => options.piModels ?? [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => models,
      findModel: (reference: string) => models.find((model) => reference === `copilot/${model.id}` || reference === model.id) ?? null,
      defaultModelReference: () => `copilot/${models[0]!.id}`,
      // A turn whose prompt names HOLD stays open until the CLI is told to cancel it.
      reopenSession: async (request: { model?: string | null }) => {
        let release: (() => void) | null = null;
        let cancelled = false;
        let current = request?.model ?? models[0]!.id;
        return {
          id: `copilot-${Math.random().toString(36).slice(2, 8)}`,
          currentModelId: () => current,
          setModel: async (next: string) => { current = next; },
          catalog: () => ({ models, currentModelId: current }),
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
  const create = async (presetId = 'default', extra: Record<string, unknown> = {}) => {
    const created = await host.create({ scope, title: presetId, prompt: 'Hi.', cwd: dataDir, backend: 'copilot', presetId, wait: true, ...extra });
    await created.settled;
    return created.record.id;
  };
  const children = (parentId: string) => host.records().filter((record) => record.parentId === parentId);
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(check()).toBe(true);
  };
  return { host, create, children, until, prompts, settings, scope };
}

describe('Copilot sub-agents through the MCP task tool', () => {
  it('switches the CLI\'s own sub-agent tools off', () => {
    expect(OWN_SUBAGENT_ARGS[0]).toBe('--excluded-tools');
    expect(OWN_SUBAGENT_ARGS).toEqual(expect.arrayContaining(['task', 'read_agent', 'write_agent', 'list_agents']));
  });

  it('offers task to a preset that may delegate, not to one with a tool list that leaves it out', async () => {
    const { host, create } = await rig();
    expect(host.copilotMcpTools(await create('default')).tools().map((tool) => tool.name)).toContain('task');
    // The Workspace Master/Change Master preset may delegate, so it keeps task (ADR-0113).
    expect(host.copilotMcpTools(await create('workspace-master')).tools().map((tool) => tool.name)).toContain('task');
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

  it('gives a child the parent\'s approvals, allowed tools and restricted preset, and defaults to Fusion on Copilot', async () => {
    const { host, create, children, settings } = await rig({ models: [{ id: 'fusion', name: 'Fusion' }, { id: 'claude-opus-5.5', name: 'Opus' }] });
    settings.approvalPolicy = { mode: 'ask', denyPatterns: [], alwaysAllow: [] };
    const parentId = await create('checker', { model: 'copilot/claude-opus-5.5', thinking: 'medium', approvals: 'all' });
    await host.copilotMcpTools(parentId).call('task', { task: 'Look around', background: true });
    const [child] = children(parentId);
    expect(child).toMatchObject({
      parentId, backend: 'copilot', approvals: 'all', presetId: 'checker', model: 'copilot/fusion', thinking: 'high',
    });
  }, 30_000);

  it('keeps the parent\'s own approval mode, even when it is stricter than the global one', async () => {
    const { host, create, children } = await rig({
      models: [{ id: 'fusion', name: 'Fusion' }],
      settings: { approvalPolicy: { mode: 'all', denyPatterns: [], alwaysAllow: [] } },
    });
    const parentId = await create('default', { approvals: 'ask' });
    await host.copilotMcpTools(parentId).call('task', { task: 'Look around', background: true });
    expect(children(parentId)[0]).toMatchObject({ approvals: 'ask', backend: 'copilot' });
  }, 30_000);

  it('keeps an explicitly picked model, and read_only stays restricted when the caller asks for it', async () => {
    const { host, create, children } = await rig({ models: [{ id: 'fusion', name: 'Fusion' }, { id: 'claude-opus-5.5', name: 'Opus' }] });
    const parentId = await create('default', { model: 'copilot/claude-opus-5.5', approvals: 'all' });
    await host.copilotMcpTools(parentId).call('task', { task: 'Hard job', model: 'copilot/claude-opus-5.5', background: true });
    expect(children(parentId)[0]).toMatchObject({ model: 'copilot/claude-opus-5.5', presetId: 'explorer' });
    await host.copilotMcpTools(parentId).call('task', { task: 'Read only job', read_only: true, background: true });
    expect(children(parentId).find((record) => record.presetId === 'read-only')).toMatchObject({ approvals: 'all', presetId: 'read-only' });
  }, 30_000);

  it('defaults a Copilot child to Fusion High when its parent runs on another backend', async () => {
    const { host, create, children } = await rig({ models: [{ id: 'fusion', name: 'Fusion' }, { id: 'claude-opus-5.5', name: 'Opus' }] });
    const parentId = await create('default', { model: 'copilot/claude-opus-5.5', approvals: 'all' });
    const parent = host.records().find((record) => record.id === parentId)!;
    parent.backend = 'openrouter';
    parent.model = 'mock/mock-coder';
    await host.copilotMcpTools(parentId).call('task', { task: 'Look around', background: true });
    expect(children(parentId)[0]).toMatchObject({ backend: 'copilot', model: 'copilot/fusion', thinking: 'high' });
  }, 30_000);

  it('starts a child on the active backend after the backend changes, never inheriting a foreign model', async () => {
    const { host, create, children, settings } = await rig({ models: [{ id: 'fusion', name: 'Fusion' }, { id: 'claude-opus-5.5', name: 'Opus' }] });
    const parentId = await create('default', { model: 'copilot/claude-opus-5.5', approvals: 'all' });
    settings.backend = 'deepseek';
    const calls: Record<string, unknown>[] = [];
    (host as unknown as { create: (input: Record<string, unknown>) => Promise<never> }).create = async (input) => {
      calls.push(input);
      throw new Error('stop before opening');
    };
    await host.copilotMcpTools(parentId).call('task', { task: 'Look around', background: true }).catch(() => undefined);
    expect(calls[0]).toMatchObject({ backend: 'deepseek', model: null, approvals: 'all', presetId: 'explorer' });
  }, 30_000);

  it('shows agents the active backend\'s models only and starts their sessions on it', async () => {
    const fakePiModel = { provider: 'mock', id: 'mock-coder', name: 'Mock Coder', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
    const { host, create, children, scope } = await rig({
      models: [{ id: 'fusion', name: 'Fusion' }, { id: 'claude-opus-5.5', name: 'Opus' }],
      piModels: [fakePiModel],
    });
    const parentId = await create('default', { model: 'copilot/fusion' });
    const mcp = host.copilotMcpTools(parentId);
    expect((mcp.tools().find((tool) => tool.name === 'start_session')?.inputSchema.properties as Record<string, unknown> | undefined)).not.toHaveProperty('backend');
    const listed = String(await mcp.call('list_sessions', {}));
    expect(listed).toContain('Models: copilot/fusion, copilot/claude-opus-5.5');
    expect(listed).not.toContain('mock/mock-coder');
    expect(listed).toContain('Backends: copilot');
    const started = String(await mcp.call('start_session', { prompt: 'New work', backend: 'openrouter' }));
    expect(started).toContain('Started');
    const child = host.records().find((record) => record.id !== parentId && !record.parentId && record.scopeId === scope.id)!;
    expect(child).toBeDefined();
    expect(child.backend).toBe('copilot');
    expect(child.model).toMatch(/^copilot\//);
    expect(children(parentId)).toEqual([]);
  }, 30_000);

  it('drops a model from another backend when a session is created on the active one', async () => {
    const { host, scope } = await rig({ models: [{ id: 'fusion', name: 'Fusion' }] });
    const created = await host.create({ scope, title: 'Stale', prompt: 'Hi.', cwd: dataDir, backend: 'copilot', model: 'mock/mock-coder', wait: true });
    await created.settled;
    expect(created.record.model).toMatch(/^copilot\//);
  }, 30_000);
});
