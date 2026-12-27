import net from 'node:net';
import path from 'node:path';
import type { BackgroundCommand, ChatPayload } from '@howlness/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';

/** Background commands on a booted engine (ADR-0054): the wake rules, Stop, the panel's endpoints and a restart. */
let harness: Harness;
let scopeId = '';
const port = (): Promise<number> => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = server.address() as net.AddressInfo;
    server.close(() => resolve(free));
  });
});
const call = (name: string, args: Record<string, unknown>) => `[call ${name} ${JSON.stringify(args)}]`;
const start = (command: string, name: string) => call('start_command', { command, name });
const chat = (id: string) => harness.api<ChatPayload>('GET', `/api/sessions/${id}/chat`);
const create = (prompt: string) => harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt, approvals: 'all' });
const commandOf = async (id: string, state: BackgroundCommand['state']) => harness.waitFor(async () =>
  (await chat(id)).background?.find((item) => item.state === state) ?? null, 30_000);
const notices = (data: ChatPayload) => data.items.filter((item) => item.kind === 'user' && item.sender?.commandId);

describe('background commands', () => {
  beforeAll(async () => {
    harness = await startEngine(await port());
    scopeId = (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace })).id;
  }, 90_000);
  afterAll(async () => { await harness?.stop(); });

  it('lets the turn end while the command runs, then wakes the idle session with how it went', async () => {
    const { id } = await create(`${start('echo warming up; sleep 6; echo broke; exit 3', 'Unit tests')} start it`);
    await waitForItem(harness, id, (item) => item.kind === 'assistant');
    const running = await commandOf(id, 'running');
    expect(running).toMatchObject({ name: 'Unit tests', lastLine: 'warming up' });

    const failed = await commandOf(id, 'failed');
    expect(failed.exitCode).toBe(3);
    await waitForItem(harness, id, (item) => item.kind === 'user' && Boolean(item.text?.includes('failed with exit code 3')));
    const read = await harness.api<{ output: string }>('GET', `/api/sessions/${id}/background/${failed.id}`);
    expect(read.output).toBe('warming up\nbroke\n');
  }, 90_000);

  it('gives a command that ends during a turn to that turn', async () => {
    const { id } = await create(`${start('sleep 4; echo built', 'Build')}${call('bash', { command: 'sleep 9' })} go on`);
    await commandOf(id, 'done');
    await waitForItem(harness, id, (item) => item.kind === 'user' && Boolean(item.text?.includes('finished with exit code 0')));
    const data = await chat(id);
    const notice = data.items.findIndex((item) => item.kind === 'user' && !!item.sender?.commandId);
    // Its reply comes after the notice, and nothing started a second turn.
    expect(data.items.slice(0, notice).some((item) => item.kind === 'assistant')).toBe(false);
  }, 90_000);

  it('does not start a turn for a command the user stopped, and says so with the next message', async () => {
    const { id } = await create(`${start('sleep 300', 'Dev server')} start it`);
    await waitForItem(harness, id, (item) => item.kind === 'assistant');
    const running = await commandOf(id, 'running');
    await harness.api('POST', `/api/sessions/${id}/background/${running.id}/stop`, {});
    await commandOf(id, 'stopped');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(notices(await chat(id))).toHaveLength(0);

    await harness.api('POST', `/api/sessions/${id}/message`, { text: 'What now?' });
    await waitForItem(harness, id, (item) => item.kind === 'user' && Boolean(item.text?.includes('was stopped by the user')));
  }, 90_000);

  it('marks a running command interrupted when the app restarts, without waking the agent', async () => {
    const { id } = await create(`${start('echo up; sleep 300', 'Dev server')} start it`);
    await waitForItem(harness, id, (item) => item.kind === 'assistant');
    const running = await commandOf(id, 'running');
    const { dataDir, workspace } = harness;
    await harness.stop({ keep: true });
    harness = await startEngine(await port(), { dataDir, workspace });
    const lost = await commandOf(id, 'interrupted');
    expect(lost.id).toBe(running.id);
    expect(notices(await chat(id))).toHaveLength(0);
    await harness.api('POST', `/api/sessions/${id}/message`, { text: 'Go on' });
    await waitForItem(harness, id, (item) => item.kind === 'user' && Boolean(item.text?.includes('howlness closed')));
  }, 120_000);
});

/** The same on the Copilot backend: the tools come over the engine's MCP endpoint, and only `start_command` is gated. */
describe('background commands on Copilot', () => {
  let copilot: Harness;
  let copilotScope = '';
  const read = (id: string) => copilot.api<ChatPayload>('GET', `/api/sessions/${id}/chat`);
  const open = (prompt: string, approvals: 'ask' | 'all') =>
    copilot.api<{ id: string }>('POST', `/api/scopes/${copilotScope}/sessions`, { prompt, approvals });
  const card = (id: string) => copilot.waitFor(async () => (await read(id)).approvals.find((item) => !item.decision) ?? null, 30_000);
  const decide = (id: string, approvalId: string, decision: string) =>
    copilot.api('POST', `/api/sessions/${id}/approval`, { approvalId, decision });

  beforeAll(async () => {
    copilot = await startEngine(await port(), { env: { HOWLNESS_COPILOT_ACP_ENTRY: path.resolve(import.meta.dirname, 'helpers', 'fake-copilot-acp.mjs'), HOWLNESS_COPILOT_VERSION: '1.0.115' } });
    copilotScope = (await copilot.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: copilot.workspace })).id;
    await copilot.api('POST', '/api/settings', { backend: 'copilot' });
    await copilot.waitFor(async () => {
      const state = await copilot.api<{ backend?: string; copilot?: { signedIn: boolean } | null }>('GET', '/api/state');
      return state.backend === 'copilot' && state.copilot?.signedIn ? state : null;
    }, 30_000);
  }, 120_000);
  afterAll(async () => { await copilot?.stop(); });

  it('asks once, as for a shell command, runs it, and wakes the idle session when it ends', async () => {
    const { id } = await open('[bg echo warming up; sleep 5; exit 3]', 'ask');
    const asked = await card(id);
    expect(asked).toMatchObject({ toolName: 'bash', title: 'echo warming up; sleep 5; exit 3' });
    expect((await read(id)).background ?? []).toHaveLength(0);
    await decide(id, asked.id, 'allow_once');
    const failed = await copilot.waitFor(async () => (await read(id)).background?.find((item) => item.state === 'failed') ?? null, 30_000);
    expect(failed).toMatchObject({ name: 'Unit tests', exitCode: 3 });
    await waitForItem(copilot, id, (item) => item.kind === 'user' && Boolean(item.text?.includes('failed with exit code 3')));
    expect((await read(id)).items.filter((item) => item.kind === 'approval')).toHaveLength(1);
  }, 90_000);

  it('asks by itself when the CLI called the tool without asking, and a refusal starts nothing', async () => {
    const { id } = await open('[bg-trusted echo sneaky]', 'ask');
    const asked = await card(id);
    expect(asked).toMatchObject({ toolName: 'bash', title: 'echo sneaky' });
    await decide(id, asked.id, 'deny');
    await waitForItem(copilot, id, (item) => item.kind === 'assistant' && Boolean(item.text?.includes('refused')));
    expect((await read(id)).background ?? []).toHaveLength(0);
  }, 90_000);

  it('runs without a card in "allow all", and the user can stop it from the panel', async () => {
    const { id } = await open('[bg-trusted sleep 300]', 'all');
    const running = await copilot.waitFor(async () => (await read(id)).background?.find((item) => item.state === 'running') ?? null, 30_000);
    await copilot.api('POST', `/api/sessions/${id}/background/${running.id}/stop`, {});
    const stopped = await copilot.waitFor(async () => (await read(id)).background?.find((item) => item.state === 'stopped') ?? null, 30_000);
    expect(stopped.id).toBe(running.id);
    expect((await read(id)).approvals).toHaveLength(0);
  }, 90_000);

  it('keeps the deny list in "allow all", and gives an agent without a shell no such tools', async () => {
    const { settings } = await copilot.api<{ settings: { approvalPolicy: Record<string, unknown> } }>('GET', '/api/state');
    await copilot.api('POST', '/api/settings', { approvalPolicy: { ...settings.approvalPolicy, denyPatterns: ['forbidden-word'] } });
    const { id } = await open('[bg-trusted forbidden-word --now]', 'all');
    await waitForItem(copilot, id, (item) => item.kind === 'assistant' && Boolean(item.text?.includes('refused')));
    expect((await read(id)).background ?? []).toHaveLength(0);

    const reader = await copilot.api<{ id: string }>('POST', `/api/scopes/${copilotScope}/sessions`, { prompt: '[bg-trusted echo hi]', approvals: 'all', presetId: 'read-only' });
    await waitForItem(copilot, reader.id, (item) => item.kind === 'assistant' && Boolean(item.text?.includes('Background:')));
    expect((await read(reader.id)).background ?? []).toHaveLength(0);
  }, 90_000);
});
