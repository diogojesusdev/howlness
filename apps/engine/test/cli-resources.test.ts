import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { invalidateCopilotCli, listCopilotCli, parseMcpList, parseSkillList, toggleCopilotCli } from '../src/copilot/cli-resources.js';
import type { CopilotHost } from '../src/copilot/host.js';
import { isDisabled } from '../src/resource-state.js';
import { invalidateSkills } from '../src/skills.js';

const SKILLS = JSON.stringify([
  { name: 'mine', source: 'personal-copilot', path: '/h/.copilot/skills/mine', enabled: true },
  { name: 'review', source: 'plugin', path: '/m/plugins/token-core/skills/review', enabled: false },
  { name: 'terse', source: 'builtin', path: '/pkg/skills/terse', enabled: true },
]);
const MCP = JSON.stringify({
  mcpServers: {
    fetch: { source: 'plugin', sourcePlugin: 'token-core', command: 'uvx', args: ['mcp-fetch'], enabled: true },
    docs: { source: 'user', type: 'http', url: 'https://example.test/mcp', enabled: false },
  },
});

let root: string;
const saved = { copilot: process.env.COPILOT_HOME, data: process.env.HOWLNESS_DATA_DIR };

function fakeHost(calls: string[][], failOn = ''): CopilotHost {
  return {
    async runCli(args: string[]) {
      calls.push(args);
      if (args[1] === 'list') return { code: 0, stdout: args[0] === 'skill' ? `notice\n${SKILLS}` : MCP, stderr: '' };
      return args[2] === failOn
        ? { code: 1, stdout: '', stderr: 'nope' }
        : { code: 0, stdout: 'ok', stderr: '' };
    },
  } as unknown as CopilotHost;
}

beforeEach(() => {
  root = tempDir('cli-resources-');
  process.env.COPILOT_HOME = path.join(root, 'copilot');
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  fs.mkdirSync(process.env.COPILOT_HOME, { recursive: true });
  invalidateCopilotCli();
  invalidateSkills();
});

afterEach(() => {
  for (const [key, value] of [['COPILOT_HOME', saved.copilot], ['HOWLNESS_DATA_DIR', saved.data]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
  invalidateCopilotCli();
  invalidateSkills();
});

describe('Copilot CLI inventory', () => {
  it('groups skills and servers by where the CLI found them', () => {
    expect(parseSkillList(SKILLS).map((r) => [r.name, r.group, r.enabled])).toEqual([
      ['mine', 'Personal (~/.copilot)', true],
      ['review', 'Plugin · token-core', false],
      ['terse', 'Copilot built in', true],
    ]);
    expect(parseMcpList(MCP).map((r) => [r.name, r.group, r.detail, r.enabled])).toEqual([
      ['fetch', 'Plugin · token-core', 'uvx mcp-fetch', true],
      ['docs', 'User', 'https://example.test/mcp', false],
    ]);
  });

  it('treats a server its plugin disables as off and says why, whatever the switch says', () => {
    const [row] = parseMcpList(JSON.stringify({
      mcpServers: { kubernetes: { source: 'plugin', sourcePlugin: 'token-core', command: 'npx', enabled: true, disabled: true } },
    }));
    expect(row.enabled).toBe(false);
    expect(row.blockedBy).toContain('"disabled": true');
    expect(row.blockedBy).toContain('token-core');
  });

  it('reads both lists through the CLI', async () => {
    const calls: string[][] = [];
    const result = await listCopilotCli(fakeHost(calls), '/work');
    expect(result.error).toBeNull();
    expect(result.skills).toHaveLength(3);
    expect(result.mcp).toHaveLength(2);
    expect(calls).toEqual([['skill', 'list', '--json'], ['mcp', 'list', '--json']]);
  });

  it('reports an unavailable CLI instead of throwing', async () => {
    const host = { async runCli() { return null; } } as unknown as CopilotHost;
    const result = await listCopilotCli(host, '');
    expect(result.available).toBe(false);
    expect(result.error).toMatch(/not found/i);
  });
});

describe('toggleCopilotCli', () => {
  it('disables through the CLI and mirrors the switch into howlness', async () => {
    const calls: string[][] = [];
    const result = await toggleCopilotCli(fakeHost(calls), { kind: 'skill', names: ['mine'], enabled: false });
    expect(result).toEqual({ kind: 'skill', changed: ['mine'], failed: [] });
    expect(calls).toContainEqual(['skill', 'disable', 'mine']);
    expect(isDisabled('skill', 'copilot', 'mine')).toBe(true);
    await toggleCopilotCli(fakeHost([]), { kind: 'skill', names: ['mine'], enabled: true });
    expect(isDisabled('skill', 'copilot', 'mine')).toBe(false);
  });

  it('reports names the CLI refuses or does not know, and leaves howlness untouched for them', async () => {
    const result = await toggleCopilotCli(fakeHost([], 'mine'), { kind: 'skill', names: ['mine', 'ghost'], enabled: false });
    expect(result.changed).toEqual([]);
    expect(result.failed.map((f) => f.name)).toEqual(['mine', 'ghost']);
    expect(isDisabled('skill', 'copilot', 'mine')).toBe(false);
  });

  it('does not pretend to enable a server its plugin blocks', async () => {
    const calls: string[][] = [];
    const host = {
      async runCli(args: string[]) {
        calls.push(args);
        if (args[1] === 'list') return { code: 0, stdout: JSON.stringify({ mcpServers: { k8s: { source: 'plugin', sourcePlugin: 'p', command: 'x', enabled: true, disabled: true } } }), stderr: '' };
        return { code: 0, stdout: 'ok', stderr: '' };
      },
    } as unknown as CopilotHost;
    const result = await toggleCopilotCli(host, { kind: 'mcp', names: ['k8s'], enabled: true });
    expect(result.changed).toEqual([]);
    expect(result.failed[0].error).toContain('Not switched on');
    expect(calls).not.toContainEqual(['mcp', 'enable', 'k8s']);
  });

  it('switches MCP servers the same way', async () => {
    const calls: string[][] = [];
    const result = await toggleCopilotCli(fakeHost(calls), { kind: 'mcp', names: ['docs'], enabled: true });
    expect(result.changed).toEqual(['docs']);
    expect(calls).toContainEqual(['mcp', 'enable', 'docs']);
  });
});
