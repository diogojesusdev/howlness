import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppState } from '@howlness/protocol';
import { startEngine, type Harness } from './helpers/engine.js';

/**
 * The Copilot-only install (HOWLNESS_EDITION=copilot, docs/DISTRIBUTION.md) has no PI backend (OpenRouter or DeepSeek):
 * the engine must not choose one, offer one, or touch the PI runtime, whose packages that install does not even have.
 */
let harness: Harness;
let scopeId = '';
const DEEPSEEK_KEY = `sk-${'0123456789abcdef'.repeat(2)}`;
const OPENROUTER_KEY = 'sk-or-v1-0123456789abcdef';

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

describe('the Copilot-only edition', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort(), {
      env: {
        HOWLNESS_EDITION: 'copilot', HOWLNESS_FAKE_MODEL: '0',
        // Keys the full edition would use: this edition must not report their hints or offer them.
        OPENROUTER_API_KEY: OPENROUTER_KEY, DEEPSEEK_API_KEY: DEEPSEEK_KEY,
      },
    });
    scopeId = (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace })).id;
  }, 90_000);

  afterAll(async () => { await harness?.stop(); });

  it('reports its edition, the Copilot backend, and neither PI backend or its key hint', async () => {
    const state = await harness.api<AppState>('GET', '/api/state');
    expect(state.edition).toBe('copilot');
    expect(state.backend).toBe('copilot');
    expect(state.settings.backend).toBe('copilot');
    expect(state.openrouter).toBe(false);
    expect(state.openrouterKeyHint).toBeNull();
    expect(state.deepseek).toBe(false);
    expect(state.deepseekKeyHint).toBeNull();
    expect(state.deepseekKeyProblem).toBeNull();
  });

  it('keeps the Copilot backend when settings ask for a PI backend, and ignores PI keys', async () => {
    const saved = await harness.api<{ backend: string }>('POST', '/api/settings', { backend: 'openrouter', openrouterKey: 'sk-or-v1-test' });
    expect(saved.backend).toBe('copilot');
    expect((await harness.api<AppState>('GET', '/api/state')).openrouter).toBe(false);
    const deep = await harness.api<{ backend: string }>('POST', '/api/settings', { backend: 'deepseek', deepseekKey: DEEPSEEK_KEY });
    expect(deep.backend).toBe('copilot');
    const state = await harness.api<AppState>('GET', '/api/state');
    expect(state.backend).toBe('copilot');
    expect(state.deepseek).toBe(false);
    expect(state.deepseekKeyHint).toBeNull();
  });

  it('refuses to continue a session on either PI backend, with the way to get it', async () => {
    for (const backend of ['openrouter', 'deepseek']) {
      await expect(harness.api('POST', '/api/sessions/s-none/handoff', { backend }))
        .rejects.toThrow(/Copilot-only install.*npx howlness --full/s);
    }
  });

  it('answers a model-list request for a PI backend with the Copilot list only', async () => {
    const asked = await harness.api<{ models: Array<{ provider: string }> }>('GET', '/api/models?backend=deepseek');
    const copilot = await harness.api<{ models: Array<{ provider: string }> }>('GET', '/api/models?backend=copilot');
    expect(asked.models).toEqual(copilot.models);
    expect(asked.models.every((model) => model.provider === 'copilot')).toBe(true);
  });

  it('never starts the PI runtime, so its packages are not needed', async () => {
    // The full engine starts it 1.5 s after boot (see bootModels in main.ts).
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(fs.existsSync(path.join(harness.dataDir, 'pi-agent'))).toBe(false);
  });
});
