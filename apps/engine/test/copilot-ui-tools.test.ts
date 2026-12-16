import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';
import { handleMcp } from '../src/mcp-artifacts.js';

/**
 * Copilot sessions reach howlness's browser tools (ui_*) over the engine's MCP endpoint, with the same preset gating
 * as PI sessions, and a screenshot comes back as an MCP image block.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('copilot-ui-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function makeHost(withBrowser: boolean) {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: 'scope_ui', kind: 'folder', label: 'ui', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const opened: Array<{ cdp?: unknown }> = [];
  const fakeSession = {
    id: 'copilot-session-ui',
    currentModelId: () => 'fake-model',
    catalog: () => ({ models: [] }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    prompt: async () => ({ stopReason: 'end_turn' }),
    cancel: () => undefined,
    whenIdle: async () => undefined,
    close: () => undefined,
    dispose: () => undefined,
  };
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  const browser = {
    label: 'fake browser',
    has: () => true,
    isAttached: () => false,
    attach: async (_session: string, _scope: string, endpoint: string) => {
      opened.push({ cdp: endpoint });
      return { info: { title: 'Attached', url: endpoint }, reusedPage: true };
    },
    screenshot: async () => ({ bytes: Buffer.from('png-bytes'), info: { title: 'Home', url: 'http://localhost:5173/' } }),
    closeSession: async () => false,
    closeAll: async () => undefined,
  };
  const host = new SessionHost({
    hub: new EventHub(),
    timeline: { append: () => undefined, list: () => [], replace: () => undefined, read: () => [], remove: () => undefined } as never,
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async () => fakeSession,
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
    ...(withBrowser ? { ui: browser as never } : {}),
  });
  const create = async (presetId: string) => {
    const created = await host.create({ scope, title: presetId, prompt: 'Hi.', cwd: dataDir, backend: 'copilot', presetId, wait: true });
    await created.settled;
    return created.record.id;
  };
  return { host, create, opened };
}

describe('Copilot browser tools', () => {
  it('exposes ui_* for a preset that allows them, without the cdp attach', async () => {
    const { host, create, opened } = await makeHost(true);
    const mcp = host.copilotMcpTools(await create('default'));
    const tools = mcp.tools();
    expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(['ui_open', 'ui_snapshot', 'ui_act', 'ui_screenshot', 'ui_logs']));
    const open = tools.find((tool) => tool.name === 'ui_open')!;
    expect(Object.keys((open.inputSchema as { properties: object }).properties)).not.toContain('cdp');
    // A cdp argument sent anyway is ignored: it never attaches to an already-running window.
    await mcp.call('ui_open', { cdp: 'http://127.0.0.1:9333', url: 'not a url' });
    expect(opened).toEqual([]);
  }, 30_000);

  it('returns a screenshot as an image result', async () => {
    const { host, create } = await makeHost(true);
    const result = await host.copilotMcpTools(await create('default')).call('ui_screenshot', {});
    expect(typeof result).toBe('object');
    const shot = result as { text: string; images: Array<{ mimeType: string; data: string }> };
    expect(shot.images).toEqual([{ data: Buffer.from('png-bytes').toString('base64'), mimeType: 'image/png' }]);
    expect(shot.text).toContain('Screenshot of the viewport');
    const reply = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ui_screenshot', arguments: {} } }, host.copilotMcpTools(await create('default')));
    expect(reply).toMatchObject({ result: { content: [{ type: 'image', mimeType: 'image/png' }, { type: 'text' }] } });
  }, 30_000);

  it('gives a read-only preset, or a host without a browser, no ui_* tools', async () => {
    const withBrowser = await makeHost(true);
    const explorer = withBrowser.host.copilotMcpTools(await withBrowser.create('read-only')).tools().map((tool) => tool.name);
    expect(explorer.some((name) => name.startsWith('ui_'))).toBe(false);
    const without = await makeHost(false);
    const plain = without.host.copilotMcpTools(await without.create('default')).tools().map((tool) => tool.name);
    expect(plain.some((name) => name.startsWith('ui_'))).toBe(false);
  }, 30_000);
});
