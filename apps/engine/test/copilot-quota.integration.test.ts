import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { AppState, EngineEvent } from '@howlness/protocol';
import { startEngine, type Harness } from './helpers/engine.js';
import { removeTempDir, tempDir } from './helpers/tmp.js';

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

describe('the Copilot quota after the engine boots', () => {
  let harness: Harness;
  let copilotHome = '';
  let dataDir = '';

  beforeAll(async () => {
    copilotHome = tempDir('quota-copilot-');
    // The real CLI file starts with `//` comment lines, which a strict JSON parse rejects.
    fs.writeFileSync(
      path.join(copilotHome, 'config.json'),
      `// User settings belong in settings.json.\n// This file is managed automatically.\n${JSON.stringify({ lastLoggedInUser: { host: 'https://quota.example', login: 'me' } }, null, 2)}\n`,
    );
    dataDir = tempDir('quota-data-');
    fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ backend: 'copilot' }));
    harness = await startEngine(await freePort(), {
      dataDir,
      env: {
        COPILOT_HOME: copilotHome,
        HOWLNESS_COPILOT_ACP_ENTRY: path.join(import.meta.dirname, 'helpers', 'fake-copilot-acp.mjs'),
        HOWLNESS_COPILOT_VERSION: '1.0.115',
        HOWLNESS_GH_STUB: path.join(import.meta.dirname, 'helpers', 'fake-gh.mjs'),
      },
    });
  }, 90_000);

  afterAll(async () => {
    await harness?.stop();
    if (copilotHome) removeTempDir(copilotHome);
  });

  it('pushes the figure by itself once the CLI is known to be signed in, with no second state read', async () => {
    const socket = new WebSocket(`${harness.base.replace('http', 'ws')}/events?token=${harness.token}`);
    const events: EngineEvent[] = [];
    socket.on('message', (data) => events.push(JSON.parse(String(data)) as EngineEvent));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    try {
      // The window reads the state once as it opens, before the engine's first probe of the CLI has finished.
      const first = await harness.api<AppState>('GET', '/api/state');
      expect(first.copilotQuota ?? null).toBeNull();
      // Nothing reads the state again: only the engine's own probe can bring the figure.
      const pushed = await harness.waitFor(async () => events.find((event): event is Extract<EngineEvent, { type: 'copilot.quota' }> => event.type === 'copilot.quota' && !!event.quota) ?? null, 30_000);
      expect(pushed.quota).toMatchObject({ percentLeft: 17.9, used: 164126, total: 200000, unlimited: false });
    } finally {
      socket.close();
    }
    const later = await harness.api<AppState>('GET', '/api/state');
    expect(later.copilotQuota).toMatchObject({ percentLeft: 17.9 });
  }, 60_000);
});
