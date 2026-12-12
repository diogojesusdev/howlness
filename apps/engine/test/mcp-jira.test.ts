import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { listMcpServers, userMcpFile } from '../src/mcp.js';
import {
  installJiraPreset,
  JIRA_TOOLS,
  jiraPresetInfo,
  jiraServerConfig,
  uvxBinary,
} from '../src/mcp-jira.js';
import { mcpPresets } from '../src/mcp-presets.js';
import { copilotMcpServers } from '../src/sessions.js';

const ENV_KEYS = ['JIRA_PERSONAL_TOKEN', 'CONFLUENCE_PERSONAL_TOKEN', 'CONFLUENCE_URL'];

let root = '';
let cwd = '';
let previous: Record<string, string | undefined> = {};

beforeEach(() => {
  root = tempDir('mcp-jira-');
  cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  for (const key of ENV_KEYS) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
  fs.rmSync(root, { recursive: true, force: true });
});

describe('Jira MCP preset', () => {
  it('finds uvx on PATH, under its Windows name there', () => {
    const dir = path.join(root, 'bin');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'uvx.exe'), '');
    fs.writeFileSync(path.join(dir, 'uvx'), '');
    expect(uvxBinary('win32', { PATH: dir })).toBe(path.join(dir, 'uvx.exe'));
    expect(uvxBinary('linux', { PATH: dir })).toBe(path.join(dir, 'uvx'));
    expect(uvxBinary('linux', { PATH: path.join(root, 'nowhere') })).toBeNull();
  });

  it('configures the pinned server with the Jira site and token placeholders', () => {
    const config = jiraServerConfig({ jiraUrl: 'https://example.atlassian.net/' });
    expect(config).toMatchObject({
      type: 'local',
      command: 'uvx',
      args: ['--from', 'mcp-atlassian==0.24.10', 'mcp-atlassian'],
      tools: JIRA_TOOLS,
      onRequest: true,
      disabledTools: [],
      env: {
        JIRA_URL: 'https://example.atlassian.net',
        JIRA_PERSONAL_TOKEN: '${JIRA_PERSONAL_TOKEN}',
        CONFLUENCE_PERSONAL_TOKEN: '${CONFLUENCE_PERSONAL_TOKEN}',
      },
    });
    expect(config.env).not.toHaveProperty('CONFLUENCE_URL');
    expect(JIRA_TOOLS).toHaveLength(30);
    expect(new Set(JIRA_TOOLS).size).toBe(30);
    expect(JIRA_TOOLS.every((tool) => tool.startsWith('jira_') || tool.startsWith('confluence_'))).toBe(true);
    expect(jiraServerConfig({ jiraUrl: 'https://example.atlassian.net', confluenceUrl: '${CONFLUENCE_URL}' }).env)
      .toMatchObject({ CONFLUENCE_URL: '${CONFLUENCE_URL}' });
  });

  it('reports install state, and why it cannot be installed', () => {
    const dir = path.join(root, 'bin');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'uvx.exe'), '');
    const ready = jiraPresetInfo({ jiraUrl: 'https://example.atlassian.net', platform: 'win32', env: { PATH: dir } });
    expect(ready).toMatchObject({
      id: 'jira',
      version: '0.24.10',
      installed: true,
      configured: false,
      binary: path.join(dir, 'uvx.exe'),
      disabledTools: [],
      kubeconfig: null,
      unavailable: null,
    });
    expect(jiraPresetInfo({ jiraUrl: 'https://example.atlassian.net', binary: null }).unavailable).toBe('uvx is not installed');
    expect(jiraPresetInfo({ jiraUrl: '  ', binary: process.execPath }).unavailable).toBe('Set the Jira site URL in Settings first');
  });

  it('saves the user entry twice without duplicating it, and never a token value', async () => {
    const uvx = path.join(root, 'uvx.exe');
    fs.writeFileSync(uvx, '');
    // A value that must never reach mcp.json: the entry keeps the `${VAR}` placeholder.
    process.env.JIRA_PERSONAL_TOKEN = 'fake-jira-token-value';
    process.env.CONFLUENCE_PERSONAL_TOKEN = 'fake-confluence-token-value';
    process.env.CONFLUENCE_URL = 'https://confluence.example.com';
    const input = { jiraUrl: 'https://example.atlassian.net', binary: uvx, platform: 'win32', env: { ...process.env } };

    const first = await installJiraPreset(input);
    expect(first.preset).toMatchObject({ installed: true, configured: true, binary: uvx });
    expect(first.server).toMatchObject({ name: 'jira', origin: 'user', onRequest: true, config: { command: 'uvx' } });
    expect(first.server.tools).toEqual(JIRA_TOOLS);

    const second = await installJiraPreset(input);
    expect(second.server.name).toBe('jira');
    expect(listMcpServers('').filter((server) => server.name === 'jira')).toHaveLength(1);

    const file = fs.readFileSync(userMcpFile(), 'utf8');
    expect(file).toContain('https://example.atlassian.net');
    expect(file).toContain('"${JIRA_PERSONAL_TOKEN}"');
    expect(file).toContain('"${CONFLUENCE_PERSONAL_TOKEN}"');
    expect(file).toContain('"${CONFLUENCE_URL}"');
    expect(file).not.toContain('fake-jira-token-value');
    expect(file).not.toContain('fake-confluence-token-value');
    expect(file).not.toContain('https://confluence.example.com');

    // No ordinary session gets it; one that lists `jira` does, with the placeholders still raw.
    expect(copilotMcpServers(cwd).map((server) => server.name)).toEqual([]);
    const asked = copilotMcpServers(cwd, ['jira']);
    expect(asked).toEqual([expect.objectContaining({ name: 'jira' })]);
    expect(JSON.stringify(asked)).toContain('${JIRA_PERSONAL_TOKEN}');
    expect(JSON.stringify(asked)).not.toContain('fake-jira-token-value');
  });

  it('refuses to install without uvx or the Jira site URL', async () => {
    await expect(installJiraPreset({ jiraUrl: 'https://example.atlassian.net', binary: null }))
      .rejects.toThrow('uvx is not installed');
    await expect(installJiraPreset({ jiraUrl: '', binary: process.execPath }))
      .rejects.toThrow('Set the Jira site URL in Settings first');
  });

  it('lists both one-click servers', () => {
    expect(mcpPresets({ jiraUrl: 'https://example.atlassian.net' }).map((preset) => preset.id)).toEqual(['kubernetes', 'jira']);
  });
});
