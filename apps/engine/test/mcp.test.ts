import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import {
  canonicalMcpName,
  cleanMcpRequest,
  deleteMcpServer,
  disabledMcpToolDenial,
  expandMcpEnv,
  getMcpServer,
  importMcpServers,
  listMcpServers,
  mcpConfigErrors,
  normalizeMcpServer,
  saveMcpServer,
  sessionDisabledMcpTools,
  sessionMcpConfig,
  toggleMcpServer,
  trustMcpServer,
} from '../src/mcp.js';

let root = '';
let cwd = '';

function write(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}

beforeEach(() => {
  root = tempDir('mcp-');
  cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  delete process.env.HOWLNESS_PLUGIN_TEST_TOKEN;
  delete process.env.HOWLNESS_PLUGIN_TEST_JIRA;
  process.env.COPILOT_HOME = path.join(root, 'no-copilot-home');
  fs.rmSync(root, { recursive: true, force: true });
});

describe('MCP configuration', () => {
  it('reads GitHub local servers and exposes all tools directly', () => {
    const config = normalizeMcpServer('playwright', {
      type: 'local',
      command: 'npx',
      args: ['@playwright/mcp@latest'],
      env: { TOKEN: 'x' },
      tools: ['*'],
    });
    expect(config.type).toBe('local');
    expect(config.exposure).toBe('direct');
    expect(config.tools).toEqual(['*']);
  });

  it('turns a GitHub tool allow list into direct selected tools', () => {
    const config = normalizeMcpServer('github', {
      type: 'http',
      url: 'https://api.githubcopilot.com/mcp/',
      tools: ['search_code', 'get_file'],
    });
    expect(config.exposure).toBe('hidden');
    expect(config.toolExposure).toEqual({ search_code: 'direct', get_file: 'direct' });
    expect(normalizeMcpServer('none', { command: 'x', tools: [], exposure: 'direct' }).exposure).toBe('hidden');
  });

  it('normalizes GitHub millisecond timeouts to PI seconds', () => {
    expect(normalizeMcpServer('a', { command: 'x', timeout: 30000 }).timeout).toBe(30);
    expect(normalizeMcpServer('b', { command: 'x', timeout: 60 }).timeout).toBe(60);
  });

  it('rejects SSE and missing commands', () => {
    expect(() => normalizeMcpServer('legacy', { type: 'sse', url: 'https://example.com/sse' })).toThrow(/SSE/i);
    expect(() => normalizeMcpServer('broken', { type: 'stdio' })).toThrow(/command/i);
  });

  it('expands environment variables in values', () => {
    process.env.HOWLNESS_MCP_TEST_TOKEN = 'secret';
    expect(expandMcpEnv('Bearer ${HOWLNESS_MCP_TEST_TOKEN}')).toBe('Bearer secret');
    delete process.env.HOWLNESS_MCP_TEST_TOKEN;
  });

  it('saves, toggles, reads and deletes a user server', () => {
    const saved = saveMcpServer({
      cwd,
      name: 'filesystem',
      config: { type: 'local', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'], tools: ['*'] },
      target: 'user',
    });
    expect(saved.origin).toBe('user');
    expect(saved.enabled).toBe(true);
    expect(fs.existsSync(path.join(root, 'data', 'home', 'customize', 'mcp.json'))).toBe(true);
    expect(listMcpServers(cwd).map((server) => server.name)).toEqual(['filesystem']);

    const off = toggleMcpServer(cwd, 'filesystem', false);
    expect(off.enabled).toBe(false);
    expect(getMcpServer(cwd, 'filesystem').enabled).toBe(false);

    deleteMcpServer(cwd, 'filesystem');
    expect(listMcpServers(cwd)).toHaveLength(0);
  });

  it('does not run an untrusted project server until it is trusted', () => {
    write(path.join(cwd, '.mcp.json'), {
      mcpServers: {
        repo: { type: 'local', command: process.execPath, args: ['server.mjs'], tools: ['*'] },
      },
    });
    const before = listMcpServers(cwd)[0]!;
    expect(before.origin).toBe('project');
    expect(before.trusted).toBe(false);
    expect(before.enabled).toBe(false);
    expect(sessionMcpConfig(cwd).servers[0]!.enabled).toBe(false);

    const trusted = trustMcpServer(cwd, 'repo');
    expect(trusted.trusted).toBe(true);
    expect(trusted.enabled).toBe(true);
    expect(sessionMcpConfig(cwd).servers[0]!.enabled).toBe(true);
  });

  it('keeps a project server trusted while it is disabled', () => {
    write(path.join(cwd, '.mcp.json'), {
      mcpServers: { repo: { type: 'local', command: 'one' } },
    });
    trustMcpServer(cwd, 'repo');
    const off = toggleMcpServer(cwd, 'repo', false);
    expect(off.enabled).toBe(false);
    expect(off.trusted).toBe(true);
    const on = toggleMcpServer(cwd, 'repo', true);
    expect(on.enabled).toBe(true);
    expect(on.trusted).toBe(true);
  });

  it('invalidates project trust when the file changes', () => {
    const file = path.join(cwd, '.mcp.json');
    write(file, { mcpServers: { repo: { type: 'local', command: 'one' } } });
    trustMcpServer(cwd, 'repo');
    expect(listMcpServers(cwd)[0]!.trusted).toBe(true);
    write(file, { mcpServers: { repo: { type: 'local', command: 'two' } } });
    expect(listMcpServers(cwd)[0]!.trusted).toBe(false);
  });

  it('imports GitHub JSON, wrapped or bare, into the chosen target', () => {
    const imported = importMcpServers({
      cwd,
      target: 'user',
      json: JSON.stringify({
        mcpServers: {
          one: { type: 'local', command: 'one' },
          two: { type: 'http', url: 'https://example.com/mcp' },
        },
      }),
    });
    expect(imported.map((server) => server.name).sort()).toEqual(['one', 'two']);
    expect(listMcpServers(cwd)).toHaveLength(2);
    expect(importMcpServers({ cwd, target: 'user', json: JSON.stringify({ bare: { command: 'three' } }) })[0]!.name).toBe('bare');
  });

  it('writes a bare project file back as mcpServers and deletes from it', () => {
    const file = path.join(cwd, '.mcp.json');
    write(file, { bare: { command: 'node', args: ['server.mjs'] } });
    trustMcpServer(cwd, 'bare');
    deleteMcpServer(cwd, 'bare');
    const after = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(after.mcpServers).toEqual({});
    expect(after.bare).toBeUndefined();
  });
});

describe('on-request MCP servers', () => {
  const kube = { type: 'local', command: 'kube-mcp', tools: ['*'], onRequest: true, disabledTools: ['pods_delete', 'pods_exec'] };

  it('keeps onRequest and disabledTools and reports them', () => {
    write(path.join(root, 'data', 'mcp.json'), { mcpServers: { kubernetes: kube, plain: { command: 'plain' } } });
    const [kubernetes, plain] = listMcpServers(cwd);
    expect(kubernetes).toMatchObject({ name: 'kubernetes', onRequest: true, disabledTools: ['pods_delete', 'pods_exec'] });
    expect(plain!.onRequest).toBeUndefined();
    expect(normalizeMcpServer('x', { command: 'x', onRequest: false, disabledTools: [] })).not.toHaveProperty('onRequest');
  });

  it('connects an on-request server only for a session that asks for it', () => {
    write(path.join(root, 'data', 'mcp.json'), { mcpServers: { kubernetes: kube, plain: { command: 'plain' } } });
    expect(sessionMcpConfig(cwd).servers.map((server) => server.name)).toEqual(['plain']);
    expect(sessionMcpConfig(cwd, ['other']).servers.map((server) => server.name)).toEqual(['plain']);
    const asked = sessionMcpConfig(cwd, ['kubernetes']).servers;
    expect(asked.map((server) => server.name)).toEqual(['kubernetes', 'plain']);
    expect(asked[0]!.config).toMatchObject({
      exposure: 'direct',
      toolExposure: { pods_delete: 'hidden', pods_exec: 'hidden' },
    });
    expect(asked[0]!.disabledTools).toEqual(['pods_delete', 'pods_exec']);
    expect(asked[1]!.config.toolExposure).toBeUndefined();
    expect(sessionDisabledMcpTools(cwd, ['kubernetes'])).toEqual([{ name: 'kubernetes', disabledTools: ['pods_delete', 'pods_exec'] }]);
    expect(sessionDisabledMcpTools(cwd)).toEqual([]);
  });

  it('merges disabled tools into an allow list', () => {
    write(path.join(root, 'data', 'mcp.json'), {
      mcpServers: { gh: { command: 'gh-mcp', tools: ['get_file', 'delete_file'], disabledTools: ['delete_file'] } },
    });
    expect(sessionMcpConfig(cwd).servers[0]!.config.toolExposure).toEqual({ get_file: 'direct', delete_file: 'hidden' });
  });

  it('cleans a session request', () => {
    expect(cleanMcpRequest(['kubernetes', 'kubernetes', 'bad name', '', 'gh'])).toEqual(['kubernetes', 'gh']);
    expect(cleanMcpRequest('a, b')).toEqual(['a', 'b']);
    expect(cleanMcpRequest(null)).toEqual([]);
    expect(cleanMcpRequest(Array.from({ length: 20 }, (_, index) => `s${index}`))).toHaveLength(10);
  });

  it('refuses a disabled tool under every name the backends give it', () => {
    const servers = [{ name: 'kubernetes', disabledTools: ['pods_delete', 'resources_scale'] }];
    for (const name of ['mcp__kubernetes__pods_delete', 'kubernetes-pods_delete', 'kubernetes(pods_delete)', 'kubernetes/resources_scale', 'MCP__Kubernetes__Pods_Delete']) {
      expect(disabledMcpToolDenial(name, '', servers)).toMatch(/is disabled/);
    }
    expect(disabledMcpToolDenial('tool', 'Calling pods_delete on default/web', servers)).toContain('pods_delete');
    expect(disabledMcpToolDenial('tool', 'kubernetes: resources_scale', servers)).toContain('resources_scale');
    expect(disabledMcpToolDenial('mcp__kubernetes__pods_list', 'pods_list', servers)).toBeNull();
    expect(disabledMcpToolDenial('mcp__other__pods_delete', '', servers)).toBeNull();
    expect(disabledMcpToolDenial('tool', 'pods_delete_all is a different tool', servers)).toBeNull();
    expect(disabledMcpToolDenial('mcp__kubernetes__pods_delete', '', [])).toBeNull();
  });
});

describe('MCP servers from installed Copilot plugins', () => {
  let home = '';
  let pvRoot = '';
  let coreRoot = '';

  const setupPlugins = (): void => {
    home = path.join(root, 'copilot');
    process.env.COPILOT_HOME = home;
    const market = path.join(home, 'installed-plugins', 'token-plugins');
    const realPv = path.join(root, 'real-plugins', 'pv-facilitator');
    pvRoot = path.join(market, 'pv-facilitator');
    coreRoot = path.join(market, 'token-core');
    write(path.join(realPv, 'plugin.json'), { name: 'pv-facilitator', mcpServers: '.mcp.json' });
    write(path.join(realPv, '.mcp.json'), {
      mcpServers: {
        figma: { type: 'http', url: 'https://mcp.figma.com/mcp', headers: { Authorization: 'Bearer $HOWLNESS_PLUGIN_TEST_TOKEN' } },
        'mcp-atlassian': { type: 'stdio', command: 'uvx', args: ['mcp-atlassian'], env: { JIRA_URL: '$HOWLNESS_PLUGIN_TEST_JIRA', JIRA_TOKEN: '${HOWLNESS_PLUGIN_TEST_TOKEN}' } },
      },
    });
    fs.mkdirSync(market, { recursive: true });
    fs.symlinkSync(realPv, pvRoot, process.platform === 'win32' ? 'junction' : 'dir');
    write(path.join(coreRoot, 'plugin.json'), { name: 'token-core', mcpServers: './.mcp.json' });
    write(path.join(coreRoot, '.mcp.json'), {
      mcpServers: {
        figma: { type: 'http', url: 'https://other.example/mcp' },
        github: { type: 'local', command: 'node', args: ['${COPILOT_PLUGIN_ROOT}/dist/index.js'], env: { TOKEN: '$HOWLNESS_PLUGIN_TEST_TOKEN' } },
        fetch: { command: 'fetch-mcp', disabled: true },
      },
    });
    write(path.join(market, 'plain', '.mcp.json'), { mcpServers: { plain: { command: 'plain-mcp' } } });
    write(path.join(market, 'empty', 'plugin.json'), { name: 'empty' });
  };

  it('lists plugin servers with the CLI precedence, following junctions and plugin pointers', () => {
    setupPlugins();
    const servers = listMcpServers(cwd);
    const figma = servers.find((server) => server.name === 'figma')!;
    expect(figma).toMatchObject({ origin: 'plugin', plugin: 'pv-facilitator', trusted: false, enabled: false, transport: 'http', summary: 'https://mcp.figma.com/mcp' });
    expect(figma.source).toBe(path.join(pvRoot, '.mcp.json'));
    expect(figma).not.toHaveProperty('definedOff');
    expect(servers.find((server) => server.name === 'github')).toMatchObject({ origin: 'plugin', plugin: 'token-core', enabled: false, trusted: false, transport: 'stdio' });
    expect(servers.find((server) => server.name === 'fetch')).toMatchObject({ origin: 'plugin', plugin: 'token-core', disabled: true, definedOff: true, enabled: false });
    expect(servers.find((server) => server.name === 'plain')).toMatchObject({ origin: 'plugin', plugin: 'plain' });
    expect(servers.some((server) => server.plugin === 'empty')).toBe(false);
    expect(sessionMcpConfig(cwd).servers.find((server) => server.name === 'figma')?.enabled).toBe(false);
  });

  it('trusts, switches on, expands and protects plugin servers', () => {
    setupPlugins();
    const before = fs.readFileSync(path.join(pvRoot, '.mcp.json'), 'utf8');
    expect(toggleMcpServer(cwd, 'figma', true)).toMatchObject({ origin: 'plugin', trusted: true, enabled: true });
    toggleMcpServer(cwd, 'mcp-atlassian', true);
    toggleMcpServer(cwd, 'github', true);
    toggleMcpServer(cwd, 'fetch', true);
    process.env.HOWLNESS_PLUGIN_TEST_TOKEN = 'tok';
    process.env.HOWLNESS_PLUGIN_TEST_JIRA = 'https://jira.example';
    expect(getMcpServer(cwd, 'fetch')).toMatchObject({ enabled: true, trusted: true, definedOff: true });

    const session = sessionMcpConfig(cwd).servers;
    const figma = session.find((server) => server.name === 'figma')!;
    expect(figma).toMatchObject({ scope: 'plugin', enabled: true });
    expect(figma.config.headers).toEqual({ Authorization: 'Bearer tok' });
    const atlassian = session.find((server) => server.name === 'mcp-atlassian')!;
    expect(atlassian.config.env).toMatchObject({ JIRA_URL: 'https://jira.example', JIRA_TOKEN: 'tok' });
    const github = session.find((server) => server.name === 'github')!;
    expect(github.config).toMatchObject({
      command: 'node',
      args: [`${coreRoot}/dist/index.js`],
      env: { TOKEN: 'tok', COPILOT_PLUGIN_ROOT: coreRoot, PLUGIN_ROOT: coreRoot, CLAUDE_PLUGIN_ROOT: coreRoot },
    });
    expect(session.find((server) => server.name === 'fetch')?.enabled).toBe(true);

    expect(toggleMcpServer(cwd, 'figma', false)).toMatchObject({ enabled: false, trusted: true });
    expect(() => deleteMcpServer(cwd, 'figma')).toThrow(/managed by its plugin/);
    expect(fs.readFileSync(path.join(pvRoot, '.mcp.json'), 'utf8')).toBe(before);
  });

  it('lets a user or project server win a plugin name and reports a bad plugin pointer', () => {
    setupPlugins();
    write(path.join(root, 'data', 'home', 'customize', 'mcp.json'), { mcpServers: { figma: { command: 'user-figma' } } });
    expect(listMcpServers(cwd).find((server) => server.name === 'figma')?.origin).toBe('user');
    write(path.join(cwd, '.mcp.json'), { mcpServers: { figma: { command: 'project-figma' } } });
    expect(listMcpServers(cwd).find((server) => server.name === 'figma')?.origin).toBe('project');
    write(path.join(coreRoot, 'plugin.json'), { name: 'token-core', mcpServers: 'missing.json' });
    expect(mcpConfigErrors(cwd).some((error) => error.includes('missing.json'))).toBe(true);
  });
});

describe('canonicalMcpName', () => {
  it('names a Copilot CLI call to a known server mcp__server__tool, whatever kind the CLI guessed', () => {
    const servers = ['github-mcp-server', 'fetch'];
    expect(canonicalMcpName('read', 'github-mcp-server-get_file_contents', servers)).toBe('mcp__github-mcp-server__get_file_contents');
    expect(canonicalMcpName('tool', 'fetch(fetch)', servers)).toBe('mcp__fetch__fetch');
    expect(canonicalMcpName('read', 'Read file.ts', servers)).toBeNull();
  });
});
