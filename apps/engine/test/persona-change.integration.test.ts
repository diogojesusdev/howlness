import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';

/**
 * A persona picked in the middle of a chat (ADR-0038): PI only takes a persona's prompt and tools while a session is being
 * built, so the engine opens it again on the same conversation. The mock model quotes what its system prompt holds.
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

/** Sends a prompt and waits for a reply that says `expected`. */
const ask = async (id: string, text: string, expected: string): Promise<void> => {
  await harness.api('POST', `/api/sessions/${id}/message`, { text });
  await waitForItem(harness, id, (item) => item.kind === 'assistant' && !!item.text?.includes(expected), 45_000);
};

describe('changing the persona during a chat', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
    scopeId = (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace })).id;
  }, 90_000);
  afterAll(async () => { await harness?.stop(); });

  it('gives the next prompt the new persona on the same conversation', async () => {
    const session = await harness.api<SessionSummary>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'Say ok.', presetId: 'default' });
    await waitForItem(harness, session.id, (item) => item.kind === 'assistant', 45_000);
    await ask(session.id, 'First check [system senior code reviewer]', 'System prompt has no "senior code reviewer"');

    const picked = await harness.api<SessionSummary>('POST', `/api/sessions/${session.id}/config`, { presetId: 'code-reviewer' });
    expect(picked).toMatchObject({ id: session.id, presetId: 'code-reviewer', presetName: 'Code reviewer' });
    await ask(session.id, 'Second check [system senior code reviewer]', 'You are a senior code reviewer');

    // One conversation: the file PI writes holds the prompts from before and after the change.
    const folder = path.join(harness.dataDir, 'sessions', 'pi');
    const files = fs.readdirSync(folder, { recursive: true }).map((name) => path.join(folder, String(name))).filter((file) => fs.statSync(file).isFile());
    const holding = files.map((file) => fs.readFileSync(file, 'utf8')).filter((text) => text.includes('First check'));
    expect(holding).toHaveLength(1);
    expect(holding[0]).toContain('Second check');
  }, 120_000);

  it('refuses a persona that does not exist and keeps the one it has', async () => {
    const session = await harness.api<SessionSummary>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'Say ok.', presetId: 'default' });
    await waitForItem(harness, session.id, (item) => item.kind === 'assistant', 45_000);
    await expect(harness.api('POST', `/api/sessions/${session.id}/config`, { presetId: 'nobody' })).rejects.toThrow(/Unknown persona/);
    const state = await harness.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
    expect(state.sessions.find((item) => item.id === session.id)?.presetId).toBe('default');
  }, 90_000);
});
