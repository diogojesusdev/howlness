import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppState, ModelInfo } from '@howlness/protocol';
import { startEngine, type Harness } from './helpers/engine.js';

const KEY = `sk-${'0123456789abcdef'.repeat(2)}`;
const FOREIGN = 'sk-or-v1-0123456789abcdef';

let harness: Harness;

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

describe('the DeepSeek backend on the PI loop', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort(), {
      env: { HOWLNESS_FAKE_MODEL: '0', OPENROUTER_API_KEY: '', DEEPSEEK_API_KEY: FOREIGN },
    });
    await harness.api('POST', '/api/settings', { backend: 'deepseek' });
  }, 90_000);

  afterAll(async () => { await harness?.stop(); });

  it('reports a stored key that cannot be DeepSeek\'s, without echoing it', async () => {
    const state = await harness.api<AppState>('GET', '/api/state');
    expect(state.deepseek).toBe(false);
    expect(state.deepseekKeyProblem?.foreign).toEqual({ what: 'an OpenRouter key', prefix: 'sk-or-' });
    expect(state.deepseekKeyProblem?.text).toContain('not a DeepSeek key');
    expect(JSON.stringify(state)).not.toContain('0123456789abcdef');
  });

  it('refuses another provider\'s key and keeps the problem it already has', async () => {
    await expect(harness.api('POST', '/api/settings', { deepseekKey: 'sk-ant-api03-abcdefghijklmnop' }))
      .rejects.toThrow(/Anthropic key/);
    const state = await harness.api<AppState>('GET', '/api/state');
    expect(state.deepseek).toBe(false);
    expect(state.deepseekKeyProblem?.foreign?.prefix).toBe('sk-or-');
  });

  it('takes a DeepSeek key and lists only that provider\'s models for the backend', async () => {
    await harness.api('POST', '/api/settings', { deepseekKey: KEY });
    const state = await harness.api<AppState>('GET', '/api/state');
    expect(state.deepseek).toBe(true);
    expect(state.deepseekKeyProblem).toBeNull();
    expect(state.deepseekKeyHint).toBe('sk-012345…cdef');
    expect(state.backend).toBe('deepseek');

    // The catalogue loads in the background after a key is saved.
    const allowed = await harness.waitFor(async () => {
      const answer = await harness.api<{ models: ModelInfo[] }>('GET', '/api/models?backend=deepseek');
      return answer.models.length ? answer.models : null;
    });
    expect(allowed.map((model) => `${model.provider}/${model.id}`)).toEqual(['deepseek/deepseek-flash']);

    const all = await harness.api<{ models: ModelInfo[] }>('GET', '/api/models?backend=deepseek&all=1');
    expect(all.models.map((model) => `${model.provider}/${model.id}`)).toEqual([
      'deepseek/deepseek-flash',
      'deepseek/deepseek-v4-pro',
    ]);
    expect(all.models.every((model) => model.provider === 'deepseek')).toBe(true);
    // The state read before the refresh still has the old (empty) catalogue; the next one carries the allowed model.
    const refreshed = await harness.api<AppState>('GET', '/api/state');
    expect(refreshed.models.map((model) => `${model.provider}/${model.id}`)).toEqual(['deepseek/deepseek-flash']);
  });

  it('keeps the OpenRouter catalogue free of DeepSeek\'s models', async () => {
    const answer = await harness.api<{ models: ModelInfo[] }>('GET', '/api/models?backend=openrouter&all=1');
    expect(answer.models.every((model) => model.provider !== 'deepseek')).toBe(true);
  });
});
