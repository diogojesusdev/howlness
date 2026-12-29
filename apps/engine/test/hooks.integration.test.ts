import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EngineEvent, HookDefinition, HookInfo, ScopeCapabilities, SessionSummary, TimelineItem } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';

/** Agentic hooks against a real engine and the mock model: saved through the API, run at the triggers sessions fire. */
let harness: Harness;
let scopeId = '';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const hook = (patch: Partial<HookDefinition>): HookDefinition => ({
  name: 'Hook',
  enabled: true,
  triggers: [],
  actions: [],
  scope: { mode: 'all' },
  prompt: '',
  model: 'auto',
  effort: 'low',
  contextLimit: 64_000,
  tools: 'none',
  timeoutSec: 60,
  maxRedo: 2,
  priority: 0,
  ...patch,
});

const save = (definition: HookDefinition) => harness.api<HookInfo>('POST', '/api/hooks', { id: null, hook: definition });

describe('agentic hooks', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort(), { env: {
      HOWLNESS_COPILOT_ACP_ENTRY: path.resolve(import.meta.dirname, 'helpers', 'fake-copilot-acp.mjs'),
      HOWLNESS_COPILOT_VERSION: '1.0.115',
    } });
    scopeId = (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace })).id;
  }, 90_000);

  afterAll(async () => { await harness?.stop(); });

  it('keeps hooks as files in the home folder and refuses an action the trigger does not offer', async () => {
    const saved = await save(hook({ name: 'No shell', triggers: [{ on: 'before-tool-call', tools: ['bash'] }], actions: ['deny'], reason: 'the shell is off-limits here' }));
    expect(saved.path).toBe(path.join(harness.dataDir, 'home', 'customize', 'agentic-hooks', 'no-shell.hook.md'));
    expect(fs.readFileSync(saved.path, 'utf8')).toContain('the shell is off-limits here');
    await expect(save(hook({ name: 'Bad', triggers: [{ on: 'after-agent-output' }], actions: ['deny'] }))).rejects.toThrow(/not offered/);
    const listed = await harness.api<{ hooks: HookInfo[] }>('GET', '/api/hooks');
    expect(listed.hooks.filter((item) => item.origin !== 'builtin').map((item) => item.id)).toEqual(['no-shell']);
    const shipped = listed.hooks.filter((item) => item.origin === 'builtin');
    expect(shipped.length).toBeGreaterThan(0);
    expect(shipped.every((item) => !item.enabled)).toBe(true);
  }, 90_000);

  it('keeps omitted activation off and uses the workspace choice at the next trigger', async () => {
    const text = 'hook opt-in probe';
    const { enabled: _enabled, ...definition } = hook({
      name: 'Opt-in probe', triggers: [{ on: 'user-prompt', textMatches: text }],
      actions: ['deny'], reason: 'opt-in hook ran',
    });
    const saved = await harness.api<HookInfo>('POST', '/api/hooks', { hook: definition });
    const url = `/api/scopes/${scopeId}/capabilities`;
    const setWorkspace = (value: 'on' | 'off' | null) => harness.api('POST', url, { kind: 'hook', ids: [saved.id], value });
    const workspaceRow = async () => (await harness.api<ScopeCapabilities>('GET', url)).hooks.find((row) => row.id === saved.id);
    const start = () => harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: text });

    try {
      expect(saved.enabled).toBe(false);
      await expect(harness.api('POST', `/api/hooks/${saved.id}/enabled`, {})).rejects.toThrow(/400/);
      expect(await workspaceRow()).toMatchObject({ inherited: 'off', override: null, effective: 'off' });
      const inheritedOff = await start();
      await waitForItem(harness, inheritedOff.id, (item) => item.kind === 'assistant', 45_000);

      await setWorkspace('on');
      expect(await workspaceRow()).toMatchObject({ inherited: 'off', override: 'on', effective: 'on' });
      const optedIn = await start();
      const denial = await waitForItem(harness, optedIn.id, (item) => item.kind === 'error', 45_000);
      expect(denial.kind === 'error' && denial.text).toContain('opt-in hook ran');

      await harness.api('POST', `/api/hooks/${saved.id}/enabled`, { enabled: true });
      await setWorkspace('off');
      expect(await workspaceRow()).toMatchObject({ inherited: 'on', override: 'off', effective: 'off' });
      const optedOut = await start();
      await waitForItem(harness, optedOut.id, (item) => item.kind === 'assistant', 45_000);

      await setWorkspace(null);
      expect(await workspaceRow()).toMatchObject({ inherited: 'on', override: null, effective: 'on' });
    } finally {
      await harness.api('DELETE', `/api/hooks/${saved.id}`);
    }
  }, 90_000);

  it('refuses a tool call, tells the agent why, and names the hook in the chat', async () => {
    const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: '[tool] run something' });
    const row = await waitForItem(harness, session.id, (item) => item.kind === 'hook', 45_000) as Extract<TimelineItem, { kind: 'hook' }>;
    expect(row.trigger).toBe('before-tool-call');
    expect(row.runs[0]).toMatchObject({ name: 'No shell', outcome: 'denied' });
    const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.ok === false, 45_000);
    expect(tool.kind === 'tool' && tool.resultText).toContain('the shell is off-limits here');
    expect(tool.kind === 'tool' && tool.resultText).toContain('howlness:settings/workspace/hooks/no-shell');
    const run = await harness.api<{ hookId: string; decision: { decision: string } }>('GET', `/api/hooks/runs/${row.runs[0]!.runId}`);
    expect(run).toMatchObject({ hookId: 'no-shell', decision: { decision: 'deny' } });
  }, 90_000);

  it('stops a message before the agent sees it, and switching the hook off lets it through', async () => {
    const saved = await save(hook({ name: 'No secrets', triggers: [{ on: 'user-prompt', textMatches: '(?i)password' }], actions: ['deny'], reason: 'it names a password' }));
    const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'My password is hunter2' });
    const error = await waitForItem(harness, session.id, (item) => item.kind === 'error', 45_000);
    expect(error.kind === 'error' && error.text).toContain('it names a password');
    const chat = await harness.api<{ items: TimelineItem[] }>('GET', `/api/sessions/${session.id}/chat`);
    expect(chat.items.some((item) => item.kind === 'assistant')).toBe(false);

    await harness.api('POST', `/api/hooks/${saved.id}/enabled`, { enabled: false });
    const next = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'My password is hunter2' });
    await waitForItem(harness, next.id, (item) => item.kind === 'assistant', 45_000);
  }, 90_000);

  it('skips a hook that is out of scope', async () => {
    await harness.api('DELETE', '/api/hooks/no-shell');
    await save(hook({ name: 'Elsewhere', triggers: [{ on: 'before-tool-call', tools: ['bash'] }], actions: ['deny'], reason: 'nope', scope: { mode: 'include', folders: [path.join(harness.dataDir, 'not-this-one')] } }));
    const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: '[tool] run something', approvals: 'safe' });
    // Not refused by the hook: the call goes on to the approval policy, which asks the user.
    await waitForItem(harness, session.id, (item) => item.kind === 'approval', 45_000);
    const chat = await harness.api<{ items: TimelineItem[] }>('GET', `/api/sessions/${session.id}/chat`);
    expect(chat.items.some((item) => item.kind === 'hook')).toBe(false);
  }, 90_000);

  it('does not use a non-Copilot hook model when the default backend is Copilot', async () => {
    await harness.api('POST', '/api/settings', { backend: 'copilot' });
    try {
      const { run } = await harness.api<{ run: { outcome: string; error: string | null } }>('POST', '/api/hooks/dry-run', {
        hook: hook({
          triggers: [{ on: 'before-tool-call', tools: ['bash'] }],
          actions: ['deny'],
          prompt: 'Check the command.',
          model: 'mock/mock-coder',
        }),
        values: { tool: 'bash', command: 'echo hello' },
      });
      expect(run.outcome).toBe('failed');
      expect(run.error).toContain('Choose a Copilot model or auto');
    } finally {
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
    }
  }, 90_000);

  it('does not call a refused tool call of a no-tool hook a failure', async () => {
    await harness.api('POST', '/api/settings', { backend: 'copilot' });
    try {
      const { run } = await harness.api<{ run: { outcome: string; error: string | null; decision: { decision: string } | null } }>('POST', '/api/hooks/dry-run', {
        hook: hook({
          triggers: [{ on: 'before-tool-call', tools: ['bash'] }],
          actions: ['deny'],
          prompt: '[hook-tool] Check {{tool.command}}.',
          runAs: 'oneshot',
        }),
        values: { tool: 'bash', command: 'git commit -m x' },
      });
      expect(run.error).toBeNull();
      expect(run.outcome).not.toBe('failed');
      expect(run.decision?.decision ?? 'none').toBe('none');
    } finally {
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
    }
  }, 90_000);

  it('keeps session setup for Copilot hooks', async () => {
    await harness.api('POST', '/api/settings', { backend: 'copilot' });
    try {
      const definition = hook({
        triggers: [{ on: 'before-tool-call', tools: ['bash'] }],
        actions: ['deny'],
        prompt: '[inspect-hook] Check {{tool.command}}.',
      });
      const dryRun = async (definition: HookDefinition) => {
        const { run } = await harness.api<{ run: { answer: string; error: string | null } }>('POST', '/api/hooks/dry-run', {
          hook: definition,
          values: { tool: 'bash', command: 'echo example' },
        });
        expect(run.error).toBeNull();
        return JSON.parse(run.answer) as { prompt: string; mcpServers: Array<{ name: string }> };
      };
      const quick = await dryRun({ ...definition, runAs: 'oneshot' });
      expect(quick.prompt).toContain('Check echo example.');
      expect(quick.prompt).toContain('<harness_instructions>');
      expect(quick.mcpServers.some((server) => server.name === 'howlness')).toBe(true);

      const full = await dryRun({ ...definition, runAs: 'session', tools: 'session' });
      expect(full.prompt).toContain('Check echo example.');
      expect(full.prompt).toContain('<harness_instructions>');
      expect(full.mcpServers.some((server) => server.name === 'howlness')).toBe(true);
    } finally {
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
    }
  }, 90_000);

  it.each(['copilot', 'openrouter'])('keeps a %s redo in the same running turn and publishes only its accepted answer', async (backend) => {
    await harness.api('POST', '/api/settings', { backend });
    const saved = await save(hook({
      name: 'Check output', triggers: [{ on: 'before-agent-output' }], runAs: 'self-check-wait',
      prompt: '[output-check] Check before finishing.',
    }));
    const events: EngineEvent[] = [];
    const socket = new WebSocket(`${harness.base.replace('http', 'ws')}/events?token=${harness.token}`);
    socket.on('message', (data) => events.push(JSON.parse(String(data)) as EngineEvent));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    try {
      const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: '[output-check] Answer the request.' });
      await waitForItem(harness, session.id, (item) => item.kind === 'user' && item.from === 'hook');
      const pending = await harness.api<{ items: TimelineItem[] }>('GET', `/api/sessions/${session.id}/chat`);
      expect(pending.items.filter((item) => item.kind === 'assistant')).toEqual([]);
      const state = await harness.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
      expect(state.sessions.find((item) => item.id === session.id)?.state).toBe('running');
      expect(events.some((event) => event.sessionId === session.id && event.type === 'run.end')).toBe(false);

      await harness.waitFor(async () => events.find((event) => event.sessionId === session.id && event.type === 'run.end'));
      const chat = await harness.api<{ items: TimelineItem[] }>('GET', `/api/sessions/${session.id}/chat`);
      const answers = chat.items.filter((item) => item.kind === 'assistant');
      expect(answers).toHaveLength(1);
      if (backend === 'copilot') expect(answers[0]).toMatchObject({ text: 'Checked final answer.' });
      const own = events.filter((event) => event.sessionId === session.id);
      expect(own.filter((event) => event.type === 'run.start')).toHaveLength(1);
      expect(own.filter((event) => event.type === 'run.end')).toHaveLength(1);
      const messages = own.filter((event) => event.type === 'message.end' && event.text.trim());
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({ itemId: answers[0]!.id, text: answers[0]!.kind === 'assistant' ? answers[0]!.text : '' });
      expect(own.indexOf(messages[0]!)).toBeLessThan(own.findIndex((event) => event.type === 'run.end'));
    } finally {
      socket.close();
      await harness.api('DELETE', `/api/hooks/${saved.id}`);
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
    }
  }, 90_000);

  it('publishes a hook rewrite under the saved answer identity, with its original kept', async () => {
    await harness.api('POST', '/api/settings', { backend: 'copilot' });
    const saved = await save(hook({
      name: 'Rewrite output', triggers: [{ on: 'before-agent-output' }], actions: ['rewrite-reply'],
      prompt: '[rewrite-output] Rewrite the answer.', runAs: 'oneshot',
    }));
    const events: EngineEvent[] = [];
    const socket = new WebSocket(`${harness.base.replace('http', 'ws')}/events?token=${harness.token}`);
    socket.on('message', (data) => events.push(JSON.parse(String(data)) as EngineEvent));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    try {
      const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'Answer the request.' });
      await harness.waitFor(async () => events.find((event) => event.sessionId === session.id && event.type === 'run.end'));
      const chat = await harness.api<{ items: TimelineItem[] }>('GET', `/api/sessions/${session.id}/chat`);
      const answers = chat.items.filter((item) => item.kind === 'assistant');
      expect(answers).toHaveLength(1);
      expect(answers[0]).toMatchObject({ text: 'Checked and rewritten answer.', original: expect.any(String), rewrittenBy: ['Rewrite output'] });
      const messages = events.filter((event) => event.sessionId === session.id && event.type === 'message.end' && event.text.trim());
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({ itemId: answers[0]!.id, text: 'Checked and rewritten answer.' });
      // The rewrite publishes one update, then settling adds the whole turn's time to the same item in another.
      expect(events.filter((event) => event.sessionId === session.id && event.type === 'timeline.item' && event.item.id === answers[0]!.id).at(-1)).toMatchObject({ item: answers[0] });
    } finally {
      socket.close();
      await harness.api('DELETE', `/api/hooks/${saved.id}`);
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
    }
  }, 90_000);

  it('keeps a hidden hook run quiet: its run.end is quiet and it raises no notice', async () => {
    await harness.api('POST', '/api/settings', { backend: 'copilot' });
    const saved = await save(hook({
      name: 'Quiet check', triggers: [{ on: 'before-agent-output' }], actions: ['rewrite-reply'],
      prompt: '[rewrite-output] Rewrite the answer.', runAs: 'session', tools: 'session',
    }));
    const events: EngineEvent[] = [];
    const socket = new WebSocket(`${harness.base.replace('http', 'ws')}/events?token=${harness.token}`);
    socket.on('message', (data) => events.push(JSON.parse(String(data)) as EngineEvent));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    try {
      const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'Answer the request.' });
      await harness.waitFor(async () => events.find((event) => event.sessionId === session.id && event.type === 'run.end'));
      const others = events.filter((event) => event.sessionId !== session.id);
      const hookEnds = others.filter((event) => event.type === 'run.end');
      expect(hookEnds.length).toBeGreaterThan(0);
      expect(hookEnds.every((event) => event.type === 'run.end' && event.quiet === true)).toBe(true);
      expect(others.some((event) => event.type === 'notice')).toBe(false);
    } finally {
      socket.close();
      await harness.api('DELETE', `/api/hooks/${saved.id}`);
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
    }
  }, 90_000);

  it('stops an output check without publishing its pending answer', async () => {
    await harness.api('POST', '/api/settings', { backend: 'copilot' });
    const saved = await save(hook({
      name: 'Slow output check', triggers: [{ on: 'before-agent-output' }], actions: ['rewrite-reply'],
      prompt: '[slow] Check the answer.', runAs: 'oneshot',
    }));
    try {
      const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'Answer the request.' });
      await waitForItem(harness, session.id, (item) => item.kind === 'hook');
      const pending = await harness.api<{ items: TimelineItem[] }>('GET', `/api/sessions/${session.id}/chat`);
      expect(pending.items.some((item) => item.kind === 'assistant')).toBe(false);
      await harness.api('POST', `/api/sessions/${session.id}/abort`);
      await harness.waitFor(async () => {
        const state = await harness.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
        return state.sessions.find((item) => item.id === session.id)?.state === 'interrupted';
      });
      const chat = await harness.api<{ items: TimelineItem[] }>('GET', `/api/sessions/${session.id}/chat`);
      expect(chat.items.some((item) => item.kind === 'assistant')).toBe(false);
    } finally {
      await harness.api('DELETE', `/api/hooks/${saved.id}`);
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
    }
  }, 90_000);
});
