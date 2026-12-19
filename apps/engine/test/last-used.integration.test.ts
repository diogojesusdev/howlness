import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';

/**
 * The model, effort and context a user last ran a session with are the choice a new session starts on, and they
 * survive a restart. Needs its own engine boot: the choices are settings of the whole data folder, so a test that
 * writes them must not change the defaults the other integration tests see.
 */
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

interface Session {
  id: string;
  model: string | null;
  thinking: string | null;
  contextLimit: number | null;
  contextTier: string | null;
}

async function createSession(extra: Record<string, unknown> = {}): Promise<Session> {
  return harness.api('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'Say ok.', ...extra });
}

const lastUsed = () => JSON.parse(fs.readFileSync(path.join(harness.dataDir, 'settings.json'), 'utf8')).lastUsed;

describe('the last used model, effort and context', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
    scopeId = (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace })).id;
  }, 90_000);

  afterAll(async () => { await harness?.stop(); });

  it('starts the next session on all three, and keeps them in the settings file', async () => {
    const chosen = await createSession({ model: 'mock/mock-alt', thinking: 'low', contextLimit: 64_000 });
    expect(chosen).toMatchObject({ model: 'mock/mock-alt', thinking: 'low', contextLimit: 64_000 });
    await waitForItem(harness, chosen.id, (item) => item.kind === 'assistant', 45_000);
    expect(lastUsed().openrouter).toMatchObject({ model: 'mock/mock-alt', thinking: 'low', contextLimit: 64_000 });

    // Nothing picked: the session follows what the user last used instead of the built-in default.
    const next = await createSession();
    expect(next).toMatchObject({ model: 'mock/mock-alt', thinking: 'low', contextLimit: 64_000 });
  }, 90_000);

  it('changes the remembered context when a live session is configured', async () => {
    const session = await createSession();
    await waitForItem(harness, session.id, (item) => item.kind === 'assistant', 45_000);
    await harness.api('POST', `/api/sessions/${session.id}/config`, { contextLimit: 32_000 });
    expect(lastUsed().openrouter.contextLimit).toBe(32_000);
  }, 90_000);

  it('drops a remembered cap the chosen model cannot take instead of failing the session', async () => {
    await createSession({ model: 'mock/mock-alt', contextLimit: 200_000 });
    expect(lastUsed().openrouter.contextLimit).toBe(200_000);
    // mock-coder's window is 128k: the remembered 200k cap would be refused, so the session starts on its maximum.
    const smaller = await createSession({ model: 'mock/mock-coder' });
    expect(smaller.contextLimit).toBeNull();
  }, 90_000);

  it('starts on the context size chosen in Settings, ahead of the last used one, and drops a cap the model cannot take', async () => {
    await createSession({ model: 'mock/mock-alt', contextLimit: 64_000 });
    await harness.api('POST', '/api/settings', { defaultContext: { contextLimit: 32_000 } });
    expect(await createSession({ model: 'mock/mock-alt' })).toMatchObject({ contextLimit: 32_000 });
    // An explicit choice still wins.
    expect(await createSession({ model: 'mock/mock-alt', contextLimit: 64_000 })).toMatchObject({ contextLimit: 64_000 });
    // "Model max" is a choice too: it beats the remembered cap.
    await harness.api('POST', '/api/settings', { defaultContext: { contextLimit: null } });
    expect((await createSession({ model: 'mock/mock-alt' })).contextLimit).toBeNull();
    // mock-coder's window is 128k: a 200k default is dropped instead of failing the session.
    await harness.api('POST', '/api/settings', { defaultContext: { contextLimit: 200_000 } });
    expect((await createSession({ model: 'mock/mock-coder' })).contextLimit).toBeNull();
    await harness.api('POST', '/api/settings', { defaultContext: {} });
  }, 90_000);
});
