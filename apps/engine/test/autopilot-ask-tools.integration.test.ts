import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';

/**
 * A session in autopilot has no ask-card tools on the PI backend either: ask_user, ask_user_secret and
 * request_capability are absent, and the prompt asks in the reply instead (ADR-0052). Switching mode on a live
 * session puts that in force from the next prompt, and switching back restores the tools.
 */
let harness: Harness;
let scopeId = '';

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as net.AddressInfo;
    server.close(() => resolve(port));
  });
});

interface ChatLike {
  items: Array<{ kind: string; name?: string; ok?: boolean; resultText?: string; text?: string }>;
  questions: unknown[];
  capabilities: { questions: boolean };
}

const chat = (id: string) => harness.api<ChatLike>('GET', `/api/sessions/${id}/chat`);
const tools = async (id: string) => (await harness.api<{ tools: string[] }>('GET', `/api/sessions/${id}/tools`)).tools;
const idle = (id: string) => harness.waitFor(async () => {
  const state = await harness.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
  const session = state.sessions.find((item) => item.id === id);
  return session && session.state !== 'running' ? session : null;
}, 45_000);

const ask = async (id: string, text: string, expected: string): Promise<void> => {
  await harness.api('POST', `/api/sessions/${id}/message`, { text });
  await waitForItem(harness, id, (item) => item.kind === 'assistant' && !!item.text?.includes(expected), 45_000);
  await idle(id);
};

describe('autopilot ask-card tools on PI', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
    scopeId = (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace })).id;
  }, 90_000);
  afterAll(async () => { await harness?.stop(); });

  it('starts autopilot without the ask cards and asks in its reply', async () => {
    const session = await harness.api<SessionSummary>('POST', `/api/scopes/${scopeId}/sessions`, {
      prompt: '[system call the ask_user tool (it is available)]',
      presetId: 'default',
      mode: 'autopilot',
    });
    await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && !!item.text?.includes('System prompt has no "call the ask_user tool (it is available)"'), 45_000);
    await idle(session.id);
    expect(session.mode).toBe('autopilot');
    const names = await tools(session.id);
    expect(names).toEqual(expect.arrayContaining(['list_capabilities', 'suggest_next_steps']));
    expect(names).not.toContain('ask_user');
    expect(names).not.toContain('ask_user_secret');
    expect(names).not.toContain('request_capability');
    expect((await chat(session.id)).capabilities.questions).toBe(false);

    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: '[call ask_user {"question":"Should I continue?"}]' });
    const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'ask_user' && item.resultText !== undefined, 45_000);
    const current = await chat(session.id);
    expect(tool.ok).toBe(false);
    expect(current.questions).toEqual([]);
    await idle(session.id);
  }, 120_000);

  it('drops and restores the tools from the next prompt when a live session switches mode', async () => {
    const session = await harness.api<SessionSummary>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'Say ok.', presetId: 'default' });
    await waitForItem(harness, session.id, (item) => item.kind === 'assistant', 45_000);
    await idle(session.id);
    expect(await tools(session.id)).toEqual(expect.arrayContaining(['ask_user', 'ask_user_secret', 'request_capability']));
    expect((await chat(session.id)).capabilities.questions).toBe(true);
    await ask(session.id, '[system call the ask_user tool (it is available)]', 'System prompt has "call the ask_user tool (it is available)"');

    const auto = await harness.api<SessionSummary>('POST', `/api/sessions/${session.id}/config`, { mode: 'autopilot' });
    expect(auto.mode).toBe('autopilot');
    await ask(session.id, '[system call the ask_user tool (it is available)]', 'System prompt has no "call the ask_user tool (it is available)"');
    const names = await tools(session.id);
    expect(names).not.toContain('ask_user');
    expect(names).not.toContain('ask_user_secret');
    expect(names).not.toContain('request_capability');
    expect((await chat(session.id)).capabilities.questions).toBe(false);

    const back = await harness.api<SessionSummary>('POST', `/api/sessions/${session.id}/config`, { mode: 'normal' });
    expect(back.mode).toBe('normal');
    await ask(session.id, '[system call the ask_user tool (it is available)]', 'System prompt has "call the ask_user tool (it is available)"');
    expect(await tools(session.id)).toEqual(expect.arrayContaining(['ask_user', 'ask_user_secret', 'request_capability']));
    expect((await chat(session.id)).capabilities.questions).toBe(true);
  }, 180_000);
});
