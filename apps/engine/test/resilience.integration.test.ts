import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';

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

let harness: Harness;
let scopeId = '';

const create = (prompt: string) => harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt, title: prompt.slice(0, 40) });
const stateOf = async (id: string) => (await harness.api<{ sessions: Array<{ id: string; state: string }> }>('GET', '/api/state')).sessions.find((item) => item.id === id)?.state;

describe('failure handling (mock provider)', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort(), { env: { HOWLNESS_RETRY_BASE_MS: '20' } });
    const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace });
    scopeId = scope.id;
    await harness.api('POST', '/api/settings', { resilience: { transientRetries: 3, commandTimeoutSeconds: 1 }, approvalPolicy: { mode: 'all' } });
  }, 90_000);

  afterAll(async () => { await harness?.stop(); });

  // PI retries a failed request three times by itself (four requests); the sixth failure is only survived by the engine's retry.
  it('retries a transient provider error by itself and finishes the turn without an error', async () => {
    const session = await create('[flaky 6] Say hello in the mock provider.');
    const assistant = await waitForItem(harness, session.id, (item) => item.kind === 'assistant');
    expect(assistant.text).toContain('mock provider');
    const chat = await harness.api<{ items: Array<{ kind: string }> }>('GET', `/api/sessions/${session.id}/chat`);
    expect(chat.items.some((item) => item.kind === 'error')).toBe(false);
    await harness.waitFor(async () => ((await stateOf(session.id)) === 'idle' ? true : null));
  }, 60_000);

  it('gives up after the configured retries and ends in error, as before', async () => {
    const session = await create('[flaky 99] Say hello in the mock provider.');
    const error = await waitForItem(harness, session.id, (item) => item.kind === 'error');
    expect(error.text).toMatch(/503|overloaded|unavailable/i);
    expect(await stateOf(session.id)).toBe('error');
  }, 60_000);

  it('does not retry an authentication error', async () => {
    const started = Date.now();
    const session = await create('[fail] refused');
    await waitForItem(harness, session.id, (item) => item.kind === 'error');
    expect(await stateOf(session.id)).toBe('error');
    expect(Date.now() - started).toBeLessThan(5000);
  }, 60_000);

  it('ends a hung shell command with a timeout message the agent can act on', async () => {
    const hang = process.platform === 'win32' ? 'ping -n 30 127.0.0.1 > nul' : 'sleep 30';
    const session = await create(`[call bash ${JSON.stringify({ command: hang })}] Report what happened.`);
    const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.ok !== undefined, 45_000);
    expect(tool.ok).toBe(false);
    expect(String(tool.resultText)).toMatch(/timed out after 1 seconds/i);
  }, 60_000);

  it('tells the Workspace Master that a session it launched failed, and lets it retry that session up to the cap', async () => {
    const dir = path.join(harness.workspace, 'lead');
    fs.mkdirSync(dir, { recursive: true });
    const lead = (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: dir })).id;
    await harness.api('POST', '/api/settings', { resilience: { transientRetries: 0, leadRecoveries: 1 } });
    const { session } = await harness.api<{ session: { id: string } }>('POST', `/api/scopes/${lead}/workspace-master`, {});
    const call = (tool: string, args: Record<string, unknown>) => `[call ${tool} ${JSON.stringify(args)}]`;
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: '[call start_session {"prompt":"\\u005bflaky 99] do the work","title":"flaky child"}]' });
    // (the bracket is escaped so the tag is only in the child's prompt, not in the Workspace Master's own message)

    const childOf = async () => (await harness.api<{ sessions: Array<{ id: string; launchedBy?: string | null; state: string; recovery?: { phase: string } | null }> }>('GET', '/api/state'))
      .sessions.find((item) => item.launchedBy === session.id);
    const child = await harness.waitFor(async () => { const found = await childOf(); return found?.state === 'error' ? found : null; });

    // The lead hears the failure once, with what it can do about it.
    const report = await waitForItem(harness, session.id, (item) => item.kind === 'user' && String(item.text).includes('failed:'));
    expect(String(report.text)).toContain('retry_session');
    expect(String(report.text)).toContain('recovery 1 of 1');

    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: call('retry_session', { session_id: child.id }) });
    await harness.waitFor(async () => ((await childOf())?.state === 'error' ? ((await harness.api<{ items: Array<{ kind: string; text?: string }> }>('GET', `/api/sessions/${child.id}/chat`)).items.filter((item) => item.kind === 'error').length >= 2 ? true : null) : null), 30_000);

    // The cap is one: the second retry is refused and the lead is told to go to the user.
    await harness.waitFor(async () => ((await harness.api<{ sessions: Array<{ id: string; state: string }> }>('GET', '/api/state')).sessions.find((item) => item.id === session.id)?.state === 'idle' ? true : null), 30_000);
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: call('retry_session', { session_id: child.id }) });
    const refused = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'retry_session' && String(item.resultText ?? '').includes('already recovered'), 30_000);
    expect(String(refused.resultText)).toContain('tell the user');
  }, 120_000);
});
