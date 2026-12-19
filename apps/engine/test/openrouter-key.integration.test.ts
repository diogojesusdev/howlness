import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppState } from '@howlness/protocol';
import { startEngine, type Harness } from './helpers/engine.js';

/**
 * An engine started with a key from another service — what a stored key file left behind by an older build, a hand
 * edit or another HTTP caller can produce. OpenRouter only reads `sk-or-…`, so such a value must never be sent: the
 * state says what is wrong (Settings shows it) and a session on the OpenRouter backend refuses before a provider call,
 * instead of failing mid-turn with a 401.
 */
const FOREIGN = 'ghp_SECRETSECRETSECRET0123456789';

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

describe('an engine given a key that cannot be an OpenRouter key', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort(), { env: { OPENROUTER_API_KEY: FOREIGN, HOWLNESS_FAKE_MODEL: '0' } });
    // New sessions on the OpenRouter backend, as the user's Settings would have them.
    await harness.api('POST', '/api/settings', { backend: 'openrouter' });
    scopeId = (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace })).id;
  }, 90_000);

  afterAll(async () => { await harness?.stop(); });

  it('reports no usable key, and why, in the state Settings reads', async () => {
    const state = await harness.api<AppState>('GET', '/api/state');
    expect(state.openrouter).toBe(false);
    expect(state.openrouterKeyProblem?.text).toContain('That looks like a GitHub token');
    expect(state.openrouterKeyProblem?.text).toContain('Settings');
    expect(state.openrouterKeyProblem?.foreign).toEqual({ what: 'a GitHub token', prefix: 'ghp_' });
    // The key itself is never in the state: only which token it is.
    expect(JSON.stringify(state)).not.toContain('SECRET');
  });

  it('refuses a new session on the OpenRouter backend with that sentence', async () => {
    await expect(harness.api('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'hello' }))
      .rejects.toThrow(/That looks like a GitHub token, not an OpenRouter key.*Settings/s);
  });

  it('refuses to store another foreign key, and keeps working', async () => {
    await expect(harness.api('POST', '/api/settings', { openrouterKey: 'sk-ant-api03-abcdef' }))
      .rejects.toThrow(/400.*Anthropic key/s);
    const state = await harness.api<AppState>('GET', '/api/state');
    expect(state.openrouter).toBe(false);
    expect(state.openrouterKeyProblem?.foreign?.what).toBe('a GitHub token');
  });

  it('takes an OpenRouter key and stops reporting a problem', async () => {
    await harness.api('POST', '/api/settings', { openrouterKey: 'sk-or-v1-0123456789abcdef' });
    const state = await harness.api<AppState>('GET', '/api/state');
    expect(state.openrouter).toBe(true);
    expect(state.openrouterKeyProblem).toBeNull();
    expect(state.openrouterKeyHint).toBe('sk-or-v1-…cdef');
  });
});
