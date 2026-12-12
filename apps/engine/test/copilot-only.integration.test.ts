import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppState } from '@howlness/protocol';
import { startEngine, type Harness } from './helpers/engine.js';

/**
 * The Copilot-only install (HOWLNESS_EDITION=copilot, docs/DISTRIBUTION.md) has no OpenRouter backend: the engine must
 * not choose it, offer it, or touch the PI runtime, whose packages that install does not even have.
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

describe('the Copilot-only edition', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort(), { env: { HOWLNESS_EDITION: 'copilot', HOWLNESS_FAKE_MODEL: '0' } });
    scopeId = (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace })).id;
  }, 90_000);

  afterAll(() => harness?.stop());

  it('reports its edition, the Copilot backend, and no OpenRouter', async () => {
    const state = await harness.api<AppState>('GET', '/api/state');
    expect(state.edition).toBe('copilot');
    expect(state.backend).toBe('copilot');
    expect(state.settings.backend).toBe('copilot');
    expect(state.openrouter).toBe(false);
  });

  it('keeps the Copilot backend when settings ask for OpenRouter, and ignores an OpenRouter key', async () => {
    const saved = await harness.api<{ backend: string }>('POST', '/api/settings', { backend: 'openrouter', openrouterKey: 'sk-or-v1-test' });
    expect(saved.backend).toBe('copilot');
    expect((await harness.api<AppState>('GET', '/api/state')).openrouter).toBe(false);
  });

  it('refuses to continue a session on the OpenRouter backend, with the way to get it', async () => {
    await expect(harness.api('POST', '/api/sessions/s-none/handoff', { backend: 'openrouter' }))
      .rejects.toThrow(/Copilot-only install.*npx howlness --full/s);
  });

  it('never starts the PI runtime, so its packages are not needed', async () => {
    // The full engine starts it 1.5 s after boot (see bootModels in main.ts).
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(fs.existsSync(path.join(harness.dataDir, 'pi-agent'))).toBe(false);
  });
});
