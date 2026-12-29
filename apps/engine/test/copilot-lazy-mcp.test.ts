import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { McpGateway, chooseExposure, proxyableCliServers, searchTools, type GatewayServer } from '../src/copilot/lazy-mcp.js';
import { mcpOverrideServers } from '../src/copilot/host.js';

const list = (servers: Record<string, unknown>) => `note before json\n${JSON.stringify({ mcpServers: servers })}`;

describe('proxyableCliServers', () => {
  it('keeps switched-on stdio and header http servers, resolving variables', () => {
    process.env.LAZY_TEST_TOKEN = 'tok';
    const servers = proxyableCliServers(list({
      atlassian: { command: 'uvx', args: ['${PLUGIN_ROOT}/x'], cwd: '${PLUGIN_ROOT}', env: { PLUGIN_ROOT: 'C:\\p', TOKEN: '$LAZY_TEST_TOKEN' }, source: 'plugin', enabled: true, disabled: true, tools: ['*'] },
      api: { url: 'https://x', headers: { Authorization: 'Bearer ${LAZY_TEST_TOKEN}' }, enabled: true, tools: ['a'] },
      figma: { url: 'https://figma', enabled: true },
      github: { url: 'https://gh', headers: { a: 'b' }, source: 'builtin', enabled: true },
      off: { command: 'x', enabled: false },
      unset: { command: 'x', args: ['${NOT_SET_ANYWHERE_123}'], enabled: true },
    }));
    expect(servers.map((server) => server.name)).toEqual(['atlassian', 'api']);
    expect(servers[0]).toMatchObject({ overridden: true, allow: null, transport: { command: 'uvx', args: ['C:\\p/x'], cwd: 'C:\\p', env: { TOKEN: 'tok' } } });
    expect(servers[1]).toMatchObject({ allow: ['a'], transport: { headers: { Authorization: 'Bearer tok' } } });
  });

  it('resolves a variable passed on under its own name, braced or not', () => {
    process.env.LAZY_SELF_A = 'real-a';
    process.env.LAZY_SELF_B = 'real-b';
    const [server] = proxyableCliServers(list({
      atlassian: { command: 'uvx', args: ['x'], env: { LAZY_SELF_A: '$LAZY_SELF_A', LAZY_SELF_B: '${LAZY_SELF_B}', CONCRETE: 'mine', SIBLING: '$CONCRETE' }, enabled: true },
    }));
    expect(server.transport).toMatchObject({ env: { LAZY_SELF_A: 'real-a', LAZY_SELF_B: 'real-b', CONCRETE: 'mine', SIBLING: 'mine' } });
  });

  it('prefers a concrete value of its own over the inherited one', () => {
    process.env.LAZY_OWN_WINS = 'inherited';
    const [server] = proxyableCliServers(list({ s: { command: 'x', env: { LAZY_OWN_WINS: 'own' }, enabled: true } }));
    expect(server.transport).toMatchObject({ env: { LAZY_OWN_WINS: 'own' } });
  });

  it('leaves a server whose own-named variable is not set anywhere to the CLI', () => {
    const servers = proxyableCliServers(list({
      bare: { command: 'x', env: { LAZY_SELF_MISSING_9: '$LAZY_SELF_MISSING_9' }, enabled: true },
      braced: { command: 'x', env: { LAZY_SELF_MISSING_9: '${LAZY_SELF_MISSING_9}' }, enabled: true },
      header: { url: 'https://x', headers: { Authorization: '$LAZY_SELF_MISSING_9' }, enabled: true },
    }));
    expect(servers).toEqual([]);
  });
});

describe('chooseExposure', () => {
  it('defers large servers unless the user chose otherwise', () => {
    expect(chooseExposure('a', 21, {})).toBe('deferred');
    expect(chooseExposure('a', 20, {})).toBe('direct');
    expect(chooseExposure('a', null, {})).toBe('direct');
    expect(chooseExposure('a', 96, { a: 'direct' })).toBe('direct');
    expect(chooseExposure('a', 3, { a: 'deferred' })).toBe('deferred');
  });
});

describe('searchTools', () => {
  it('ranks the tool matching most terms first', () => {
    const tool = (name: string, description: string) => ({ server: 'jira', tool: { name, description, inputSchema: {} } });
    const entries = [tool('confluence_get_page', 'Get a page'), tool('jira_get_issue', 'Get an issue'), tool('jira_add_comment', 'Comment on an issue')];
    expect(searchTools(entries, 'jira issue comment', 2).map((entry) => entry.tool.name)).toEqual(['jira_add_comment', 'jira_get_issue']);
    expect(searchTools(entries, 'zzz', 5)).toEqual([]);
  });
});

describe('mcpOverrideServers', () => {
  it('leaves out servers loaded on demand', () => {
    const text = list({ a: { command: 'x', source: 'user', enabled: true, disabled: true }, b: { command: 'y', source: 'user', enabled: true, disabled: true } });
    expect(Object.keys(mcpOverrideServers(text, new Set(['a'])))).toEqual(['b']);
  });
});

describe('McpGateway', () => {
  let dir = '';
  let gateway: McpGateway | null = null;
  afterEach(() => {
    gateway?.dispose();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads a large server once, defers it, finds and calls its tools over stdio', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazy-mcp-'));
    const script = path.join(dir, 'server.mjs');
    fs.writeFileSync(script, `
import readline from 'node:readline';
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const tools = Array.from({ length: 25 }, (_, i) => ({ name: 'tool_' + i, description: 'Tool number ' + i, inputSchema: { type: 'object' } }));
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 't', version: '1' } } });
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools } });
  else if (m.method === 'tools/call') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'ran ' + m.params.name + ' ' + JSON.stringify(m.params.arguments) }] } });
});
`);
    const text = list({ big: { command: process.execPath, args: [script], enabled: true, disabled: false } });
    gateway = new McpGateway({ cacheFile: path.join(dir, 'cache.json'), choicesFile: path.join(dir, 'choices.json') });
    expect(gateway.planCli(text)).toEqual([]);
    expect(await gateway.discoverCli()).toBe(true);
    const deferred = gateway.planCli(text);
    expect(deferred.map((server) => server.name)).toEqual(['big']);
    gateway.launched(deferred);
    const server = gateway.launchedCli()[0] as GatewayServer;
    expect(gateway.cachedTools(server)).toHaveLength(25);
    const result = await gateway.call(server, 'tool_3', { a: 1 });
    expect(result).toMatchObject({ text: 'ran tool_3 {"a":1}' });
    fs.writeFileSync(path.join(dir, 'choices.json'), JSON.stringify({ big: 'direct' }));
    expect(gateway.planCli(text)).toEqual([]);
  }, 20000);
});
