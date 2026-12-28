import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { previewHeaders, RepoArtifactStore } from '../src/repo-artifacts.js';
import { injectCanvasSdk } from '../src/canvas-sdk.js';
import { artifactMcpTools, combineMcpTools, handleMcp, ownMcpToolName } from '../src/mcp-artifacts.js';
import type { ArtifactToolHost } from '../src/artifact-tools.js';

let dataDir = '';
let previous: string | undefined;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'howlness-artifacts-'));
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterEach(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const ai = (sessionId: string) => ({ by: 'ai' as const, sessionId, sessionTitle: `Session ${sessionId}` });

describe('RepoArtifactStore', () => {
  it('keeps artifacts per scope in the app data folder and updates one by id', () => {
    const store = new RepoArtifactStore();
    const { artifact } = store.publish('scope-a', { title: 'Plan', content: '# Plan' }, ai('s1'));
    expect(artifact.kind).toBe('markdown');
    expect(store.list('scope-b').artifacts).toHaveLength(0);
    expect(fs.existsSync(path.join(dataDir, 'repo-artifacts', 'scope-a'))).toBe(true);

    const again = store.publish('scope-a', { id: artifact.id, content: '# Plan v2' }, ai('s1'));
    expect(again.created).toBe(false);
    expect(store.read('scope-a', artifact.id).content).toBe('# Plan v2');
    expect(store.list('scope-a').artifacts).toHaveLength(1);
  });

  it('refuses to overwrite what someone else changed last without the current etag', () => {
    const store = new RepoArtifactStore();
    const { artifact } = store.publish('s', { title: 'Report', content: 'one' }, ai('s1'));
    const edited = store.write('s', artifact.id, { content: 'user text', etag: artifact.etag }, { by: 'user' });
    expect(edited.artifact.lastEditor.by).toBe('user');

    expect(() => store.publish('s', { id: artifact.id, content: 'ai text' }, ai('s1'))).toThrow(/last changed by/);
    expect(() => store.publish('s', { id: artifact.id, content: 'ai text', etag: artifact.etag }, ai('s1'))).toThrow(/etag/);
    const ok = store.publish('s', { id: artifact.id, content: 'ai text', etag: edited.artifact.etag }, ai('s1'));
    expect(ok.artifact.lastEditor).toMatchObject({ by: 'ai', sessionId: 's1' });
  });

  it('copies a file in, and leaves a tombstone when deleted', () => {
    const store = new RepoArtifactStore();
    const png = path.join(dataDir, 'icon.png');
    fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const { artifact } = store.publish('s', { title: 'Icons', sourceFile: png }, ai('s1'));
    expect(artifact).toMatchObject({ kind: 'image', mime: 'image/png' });
    expect(store.read('s', artifact.id).binary).toBe(true);

    store.remove('s', artifact.id);
    expect(store.list('s').deleted.map((item) => item.id)).toEqual([artifact.id]);
    expect(() => store.get('s', artifact.id)).toThrow(/deleted/);
  });

  it('deletes several at once with one change event, skipping ids that are already gone', () => {
    const changes: number[] = [];
    const store = new RepoArtifactStore({ onChange: (_scope, list) => changes.push(list.artifacts.length) });
    const a = store.publish('s', { title: 'A', content: 'a' }, ai('s1')).artifact;
    const b = store.publish('s', { title: 'B', content: 'b' }, ai('s1')).artifact;
    const c = store.publish('s', { title: 'C', content: 'c' }, ai('s1')).artifact;
    changes.length = 0;

    const after = store.removeMany('s', [a.id, b.id, 'missing']);
    expect(after.artifacts.map((item) => item.id)).toEqual([c.id]);
    expect(after.deleted.map((item) => item.id).sort()).toEqual([a.id, b.id].sort());
    expect(changes).toEqual([1]);
    expect(fs.existsSync(path.join(dataDir, 'repo-artifacts', 's', a.id))).toBe(false);
    expect(() => store.get('s', b.id)).toThrow(/deleted/);

    changes.length = 0;
    expect(store.removeMany('s', [a.id]).artifacts).toHaveLength(1);
    expect(changes).toEqual([]);
  });

  it('marks artifacts of deleted sessions as orphans', () => {
    const store = new RepoArtifactStore({ sessionExists: (id) => id === 'alive' });
    store.publish('s', { title: 'A', content: 'a' }, ai('alive'));
    store.publish('s', { title: 'B', content: 'b' }, ai('gone'));
    const orphans = Object.fromEntries(store.list('s').artifacts.map((item) => [item.title, !!item.orphan]));
    expect(orphans).toEqual({ A: false, B: true });
  });

  it('serves previews only for a valid signature of the current version', () => {
    const store = new RepoArtifactStore();
    const { artifact } = store.publish('s', { title: 'Proto', filename: 'proto.html', content: '<p>hi</p>' }, ai('s1'));
    const [, , , scope, id, signature] = store.previewPath(artifact).split('/');
    expect(store.preview(scope!, id!, signature!)?.data.toString()).toBe('<p>hi</p>');
    expect(store.preview(scope!, id!, 'x'.repeat(signature!.length))).toBeNull();

    store.publish('s', { id: artifact.id, content: '<p>v2</p>' }, ai('s1'));
    expect(store.preview(scope!, id!, signature!)).toBeNull();
  });

  it('sandboxes HTML so a prototype cannot reach the app', () => {
    const headers = previewHeaders({ kind: 'html', mime: 'text/html', filename: 'a.html' }, false);
    expect(headers['content-security-policy']).toMatch(/^sandbox /);
    expect(headers['content-security-policy']).not.toContain('allow-same-origin');
  });

  it('checks per-session MCP tokens', () => {
    const store = new RepoArtifactStore();
    expect(store.checkSessionToken('s1', store.sessionToken('s1'))).toBe(true);
    expect(store.checkSessionToken('s2', store.sessionToken('s1'))).toBe(false);
  });

  it('auto-requests opening AI-published HTML canvases in the side panel and supports openInPanel', () => {
    const opened: Array<string | null | undefined> = [];
    const store = new RepoArtifactStore({ onChange: (_scopeId, _list, openId) => opened.push(openId) });
    const md = store.publish('s', { title: 'Notes', content: '# hi' }, ai('s1'));
    expect(opened.at(-1)).toBeNull();

    const html = store.publish('s', { title: 'Dashboard', filename: 'dash.html', content: '<html><head></head><body>hi</body></html>' }, ai('s1'));
    expect(opened.at(-1)).toBe(html.artifact.id);

    store.openInPanel('s', md.artifact.id);
    expect(opened.at(-1)).toBe(md.artifact.id);

    const injected = injectCanvasSdk(Buffer.from('<html><head><title>T</title></head><body>ok</body></html>'), html.artifact).toString('utf8');
    expect(injected).toContain('data-howlness-canvas="1"');
    expect(injected).toContain('window.howlness');
    expect(injected.indexOf('data-howlness-canvas="1"')).toBeLessThan(injected.indexOf('<title>T</title>'));
  });
});

describe('handleMcp', () => {
  const host: ArtifactToolHost = {
    publish: () => ({ text: 'Published.' }),
    list: () => 'No artifacts yet.',
    read: () => 'text',
  };
  const tools = combineMcpTools(artifactMcpTools(host), {
    tools: () => [{ name: 'start_session', description: 'Starts one.', inputSchema: { type: 'object' } }],
    call: async (name, args) => {
      if (args.fail) throw new Error('nope');
      return `ran ${name}`;
    },
  });

  it('initializes, lists the artifact and session tools and calls them', async () => {
    const init = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, tools) as { result: { protocolVersion: string } };
    expect(init.result.protocolVersion).toBe('2025-03-26');
    const list = await handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, tools) as { result: { tools: Array<{ name: string }> } };
    expect(list.result.tools.map((tool) => tool.name)).toEqual(['publish_artifact', 'read_artifacts', 'start_session']);
    const call = await handleMcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_artifacts', arguments: {} } }, tools) as { result: { content: Array<{ text: string }> } };
    expect(call.result.content[0]!.text).toBe('No artifacts yet.');
    const started = await handleMcp({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'start_session', arguments: {} } }, tools) as { result: { content: Array<{ text: string }> } };
    expect(started.result.content[0]!.text).toBe('ran start_session');
  });

  it('carries screenshots as MCP image blocks ahead of the text', async () => {
    const shots = combineMcpTools({
      tools: () => [{ name: 'ui_screenshot', description: 'Shot.', inputSchema: { type: 'object' } }],
      call: async () => ({ text: 'Screenshot taken.', images: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] }),
    });
    const reply = await handleMcp({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'ui_screenshot', arguments: {} } }, shots);
    expect(reply).toMatchObject({
      result: { content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }, { type: 'text', text: 'Screenshot taken.' }] },
    });
  });

  it('reports a failing tool as an error result', async () => {
    const failed = await handleMcp({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'start_session', arguments: { fail: true } } }, tools);
    expect(failed).toMatchObject({ result: { isError: true, content: [{ text: 'That did not work: nope' }] } });
  });

  it('sends nothing back for notifications and an error for unknown methods', async () => {
    expect(await handleMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, tools)).toBeNull();
    expect(await handleMcp({ jsonrpc: '2.0', id: 4, method: 'nope' }, tools)).toMatchObject({ error: { code: -32601 } });
  });

  it('recognises the names the Copilot CLI gives the howlness tools', () => {
    for (const name of ['howlness-start_session', 'mcp__howlness__start_session', 'howlness(start_session)', 'howlness/start_session']) {
      expect(ownMcpToolName(name)).toBe('start_session');
    }
    expect(ownMcpToolName('other-start_session')).toBeNull();
    expect(ownMcpToolName(undefined)).toBeNull();
  });
});
