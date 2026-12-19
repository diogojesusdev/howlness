import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { McpPresetInfo, McpPresetInstallResult, SessionSummary } from '@howlness/protocol';
import { repoRoot, startEngine, type Harness } from './helpers/engine.js';
import { sessionMcpConfig } from '../src/mcp.js';
import { removeTempDir } from './helpers/tmp.js';

// A stand-in for the npx program (HOWLNESS_KUBERNETES_MCP_BINARY): the preset starts it instead of npx,
// so the test never downloads anything nor needs a cluster.
const fakeRoot = path.join(repoRoot, '.test-tmp');
fs.mkdirSync(fakeRoot, { recursive: true });
const fakeBinary = path.join(fs.mkdtempSync(path.join(fakeRoot, 'kube-mcp-')), 'kubernetes-mcp-server.exe');
fs.writeFileSync(fakeBinary, '');
process.env.HOWLNESS_KUBERNETES_MCP_BINARY = fakeBinary;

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

describe('on-request MCP servers (mock provider)', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
  }, 90_000);

  afterAll(async () => {
    await harness?.stop();
    removeTempDir(path.dirname(fakeBinary));
    delete process.env.HOWLNESS_KUBERNETES_MCP_BINARY;
  });

  it('installs the Kubernetes preset and attaches it only to the session that asks for it', async () => {
    const before = await harness.api<{ presets: McpPresetInfo[] }>('GET', '/api/mcp-presets');
    expect(before.presets.map((preset) => preset.id)).toEqual(['kubernetes', 'jira']);
    expect(before.presets.find((preset) => preset.id === 'kubernetes')).toMatchObject({ installed: true, configured: false });

    const installed = await harness.api<McpPresetInstallResult>('POST', '/api/mcp-presets/kubernetes/install', {});
    expect(installed.preset.configured).toBe(true);
    expect(installed.server).toMatchObject({ name: 'kubernetes', onRequest: true, config: { command: fakeBinary } });
    expect(installed.server.disabledTools).toContain('pods_delete');

    const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace });
    const asked = await harness.api<SessionSummary>('POST', `/api/scopes/${scope.id}/sessions`, {
      prompt: 'Say hello.', title: 'with kubernetes', mcp: ['kubernetes', 'kubernetes', 'not valid'],
    });
    const plain = await harness.api<SessionSummary>('POST', `/api/scopes/${scope.id}/sessions`, { prompt: 'Say hello.', title: 'plain' });
    expect(asked.mcp).toEqual(['kubernetes']);
    expect(plain.mcp).toBeUndefined();

    const listed = await harness.api<{ sessions: SessionSummary[] }>('GET', `/api/scopes/${scope.id}/sessions`);
    expect(listed.sessions.find((session) => session.id === asked.id)?.mcp).toEqual(['kubernetes']);
    expect(listed.sessions.find((session) => session.id === plain.id)?.mcp).toBeUndefined();

    // What each session's PI MCP extension loads from the engine's own config.
    const previous = process.env.HOWLNESS_DATA_DIR;
    process.env.HOWLNESS_DATA_DIR = harness.dataDir;
    try {
      const names = (requested: string[] | undefined) => sessionMcpConfig(harness.workspace, requested).servers.map((server) => server.name);
      expect(names(asked.mcp)).toEqual(['kubernetes']);
      expect(names(plain.mcp)).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
      else process.env.HOWLNESS_DATA_DIR = previous;
    }
  }, 90_000);
});
