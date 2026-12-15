import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HookDefinition, HookInfo, TimelineItem } from '@howlness/protocol';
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

  afterAll(() => harness?.stop());

  it('keeps hooks as files in the home folder and refuses an action the trigger does not offer', async () => {
    const saved = await save(hook({ name: 'No shell', triggers: [{ on: 'before-tool-call', tools: ['bash'] }], actions: ['deny'], reason: 'the shell is off-limits here' }));
    expect(saved.path).toBe(path.join(harness.dataDir, 'home', 'customize', 'agentic-hooks', 'no-shell.hook.md'));
    expect(fs.readFileSync(saved.path, 'utf8')).toContain('the shell is off-limits here');
    await expect(save(hook({ name: 'Bad', triggers: [{ on: 'after-agent-output' }], actions: ['deny'] }))).rejects.toThrow(/not offered/);
    const listed = await harness.api<{ hooks: HookInfo[] }>('GET', '/api/hooks');
    expect(listed.hooks.filter((item) => item.origin !== 'builtin').map((item) => item.id)).toEqual(['no-shell']);
    // The shipped hooks are listed next to the user's; a test engine runs with them off (HOWLNESS_SHIPPED_HOOKS).
    const shipped = listed.hooks.filter((item) => item.origin === 'builtin');
    expect(shipped.length).toBeGreaterThan(0);
    expect(shipped.every((item) => !item.enabled)).toBe(true);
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
    const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: '[tool] run something' });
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

  it('runs the built-in Secret guard without session setup and still blocks its denial', async () => {
    await harness.api('POST', '/api/settings', { backend: 'copilot' });
    await harness.api('POST', '/api/hooks/secret-guard/enabled', { enabled: true });
    try {
      const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: '[tool] [secret-test]' });
      const row = await waitForItem(harness, session.id, (item) => item.kind === 'hook', 45_000) as Extract<TimelineItem, { kind: 'hook' }>;
      const run = await harness.waitFor(async () => {
        const run = await harness.api<{ state: string; answer: string; decision: { decision: string } }>('GET', `/api/hooks/runs/${row.runs[0]!.runId}`);
        return run.state === 'done' ? run : null;
      }, 45_000);
      const answer = JSON.parse(run.answer) as { prompt: string; mcpServers: unknown[] };
      expect(answer.prompt).toContain('fake-secret-value');
      expect(answer.prompt).toContain('<hook_input>');
      expect(answer.prompt).toContain('agentic hook in howlness');
      expect(answer.prompt).not.toContain('<harness_instructions>');
      expect(answer.mcpServers).toEqual([]);
      expect(run.decision.decision).toBe('deny');
      const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.ok === false, 45_000);
      expect(tool.kind === 'tool' && tool.ok).toBe(false);
    } finally {
      await harness.api('POST', '/api/hooks/secret-guard/enabled', { enabled: false });
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
    }
  }, 90_000);

  it('keeps session setup for other Copilot hooks', async () => {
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
});
