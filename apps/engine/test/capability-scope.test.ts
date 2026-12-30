import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CliToolSetting, CliToolStatus, Settings } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';
import { invalidateAgents, listAgents } from '../src/agents.js';
import { applyScopeCapability, capabilitySnapshot, provideHookCapabilities, scopeCapabilitiesView } from '../src/capabilities.js';
import {
  onCapabilityScopeChange,
  removeScopeCapabilities,
  resourceOn,
  scopeCapabilitiesFile,
  scopeCopilotOff,
  scopeOverrideCount,
  setScopeCapability,
  setScopeCliMode,
  setScopeSkillPersistent,
  skillPersistent,
} from '../src/capability-scope.js';
import { cliToolDenial, cliToolMode } from '../src/cli-tools.js';
import { listMcpServers, mcpServerOfTool } from '../src/mcp.js';
import { forget, isSkillPersistent, setDisabled, setSkillPersistent } from '../src/resource-state.js';
import { invalidateSkills, listSkills } from '../src/skills.js';

let root = '';
let cwd = '';
let data = '';

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

const skill = (name: string) => `---\nname: ${name}\ndescription: does ${name}\n---\n\n# ${name}\n`;

const settingsWith = (cliTools: Record<string, CliToolSetting> = {}, backend = 'openrouter'): Settings => ({ backend, cliTools }) as unknown as Settings;

const awsTool = { id: 'aws', name: 'AWS CLI', installed: true, defaultMode: 'read-only', identityNoun: 'profile', selected: null } as unknown as CliToolStatus;

/** The tests' scope ids look like the store's (`f-…`, `repo-…`): letters, digits, dashes. */
const A = 'f-scope-a';
const B = 'f-scope-b';

beforeEach(() => {
  root = tempDir('capability-scope-');
  cwd = path.join(root, 'repo');
  data = path.join(root, 'data');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = data;
  process.env.COPILOT_HOME = path.join(root, 'no-copilot-home');
  write(path.join(cwd, '.github', 'skills', 'only-here', 'SKILL.md'), skill('only-here'));
  invalidateSkills();
  invalidateAgents();
  // As the engine does: a write is visible at once, not when a cache expires.
  onCapabilityScopeChange(() => { invalidateSkills(); invalidateAgents(); });
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(root, { recursive: true, force: true });
  invalidateSkills();
  invalidateAgents();
});

describe('a workspace override', () => {
  it('lives in the app data folder, never in the workspace', () => {
    expect(setScopeCapability(A, 'skill', 'project', 'only-here', 'off')).toBe(true);
    expect(fs.existsSync(scopeCapabilitiesFile(A))).toBe(true);
    expect(scopeCapabilitiesFile(A).startsWith(path.resolve(data))).toBe(true);
    // The repository is untouched: a cloned repo must never be able to grant itself access.
    expect(fs.readdirSync(cwd).sort()).toEqual(['.github']);
  });

  it('overrides Configure both ways, for its own workspace only', () => {
    setDisabled('skill', 'project', ['only-here'], true);
    invalidateSkills();
    expect(listSkills(cwd, A).find((entry) => entry.name === 'only-here')?.disabled ?? false).toBe(true);
    setScopeCapability(A, 'skill', 'project', 'only-here', 'on');
    expect(listSkills(cwd, A).find((entry) => entry.name === 'only-here')?.disabled ?? false).toBe(false);
    // The other workspace still follows Configure, from the same folder: the cache is keyed by scope too.
    expect(listSkills(cwd, B).find((entry) => entry.name === 'only-here')?.disabled ?? false).toBe(true);
    expect(listSkills(cwd).find((entry) => entry.name === 'only-here')?.disabled ?? false).toBe(true);
  });

  it('hides a builtin skill Configure refuses to switch', () => {
    expect(resourceOn('skill', 'builtin', 'pr-review')).toBe(true);
    setScopeCapability(A, 'skill', 'builtin', 'pr-review', 'off');
    expect(listSkills(cwd, A).find((entry) => entry.name === 'pr-review')?.disabled ?? false).toBe(true);
    expect(listSkills(cwd, B).find((entry) => entry.name === 'pr-review')?.disabled ?? false).toBe(false);
  });

  it('turns on a builtin that ships off, without changing Configure', () => {
    expect(resourceOn('skill', 'builtin', 'kubernetes')).toBe(false);
    setScopeCapability(A, 'skill', 'builtin', 'kubernetes', 'on');
    expect(resourceOn('skill', 'builtin', 'kubernetes', A)).toBe(true);
    expect(resourceOn('skill', 'builtin', 'kubernetes', B)).toBe(false);
  });

  it('drops the override again on reset', () => {
    setScopeCapability(A, 'skill', 'project', 'only-here', 'off');
    expect(scopeOverrideCount(A)).toBe(1);
    setScopeCapability(A, 'skill', 'project', 'only-here', null);
    expect(scopeOverrideCount(A)).toBe(0);
    expect(fs.existsSync(scopeCapabilitiesFile(A))).toBe(false);
  });

  it('goes away with its workspace', () => {
    setScopeCapability(A, 'skill', 'project', 'only-here', 'off');
    removeScopeCapabilities(A);
    expect(fs.existsSync(scopeCapabilitiesFile(A))).toBe(false);
    expect(resourceOn('skill', 'project', 'only-here', A)).toBe(true);
  });
});

describe('CLI modes per workspace', () => {
  it('overrides Configure and falls back to it on reset', () => {
    const settings = { aws: { mode: 'read-only' } } as Record<string, CliToolSetting>;
    expect(cliToolMode(settings, 'aws')).toBe('read-only');
    expect(setScopeCliMode(A, 'aws', 'disabled')).toBe(true);
    expect(cliToolMode(settings, 'aws', A)).toBe('disabled');
    expect(cliToolMode(settings, 'aws', B)).toBe('read-only');
    setScopeCliMode(A, 'aws', null);
    expect(cliToolMode(settings, 'aws', A)).toBe('read-only');
  });

  it('is what the shell gate enforces for that workspace', () => {
    const settings = { aws: { mode: 'read-write' } } as Record<string, CliToolSetting>;
    setScopeCliMode(A, 'aws', 'read-only');
    const call = { command: 'aws s3 rm s3://bucket/key' };
    expect(cliToolDenial('bash', call, settings)).toBeNull();
    expect(cliToolDenial('bash', call, settings, A)).toContain('read-only');
    expect(cliToolDenial('bash', call, settings, B)).toBeNull();
  });
});

describe('MCP servers per workspace', () => {
  beforeEach(() => {
    write(path.join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { jira: { command: 'node', args: ['jira.js'] } } }));
  });

  it('never runs a project server an override switched on but nobody trusted', () => {
    setScopeCapability(A, 'mcp', 'project', 'jira', 'on');
    const server = listMcpServers(cwd, A).find((entry) => entry.name === 'jira');
    expect(server?.trusted).toBe(false);
    expect(server?.enabled).toBe(false);
  });

  it('trusts and switches it on through the route it comes from', () => {
    const result = applyScopeCapability({
      scopeId: A,
      scopePath: cwd,
      settings: settingsWith(),
      request: { kind: 'mcp', ids: ['jira'], value: 'on' },
    });
    expect(result.changed).toEqual(['jira']);
    const server = listMcpServers(cwd, A).find((entry) => entry.name === 'jira');
    expect(server?.trusted).toBe(true);
    expect(server?.enabled).toBe(true);
  });

  it('switches one workspace off while another keeps it', () => {
    applyScopeCapability({ scopeId: A, scopePath: cwd, settings: settingsWith(), request: { kind: 'mcp', ids: ['jira'], value: 'on' } });
    applyScopeCapability({ scopeId: A, scopePath: cwd, settings: settingsWith(), request: { kind: 'mcp', ids: ['jira'], value: 'off' } });
    expect(listMcpServers(cwd, A).find((entry) => entry.name === 'jira')?.enabled).toBe(false);
    expect(listMcpServers(cwd).find((entry) => entry.name === 'jira')?.enabled).toBe(true);
  });
});

describe('the workspace view', () => {
  it('shows the store-only PR default as inherited and follows workspace overrides', () => {
    write(path.join(cwd, 'openspec', 'config.yaml'), 'schema: spec-driven\n');
    write(path.join(cwd, '.openspec-store', 'store.yaml'), 'id: planning-store\n');
    const view = () => scopeCapabilitiesView(cwd, {}, A, []).skills.find((entry) => entry.id === 'pr-description');
    expect(view()).toMatchObject({ inherited: 'on', override: null, effective: 'on' });
    setScopeCapability(A, 'skill', 'builtin', 'pr-description', 'off');
    expect(view()).toMatchObject({ inherited: 'on', override: 'off', effective: 'off' });
    expect(listSkills(cwd, A).find((entry) => entry.name === 'pr-description')?.disabled).toBe(true);
  });

  it('lists OpenSpec hooks only in a workspace that has OpenSpec', () => {
    provideHookCapabilities(() => [
      { id: 'spec-hook', origin: 'builtin', enabled: true, tag: 'openspec' },
      { id: 'plain-hook', origin: 'builtin', enabled: true, tag: 'coding' },
    ]);
    try {
      expect(scopeCapabilitiesView(cwd, {}, A, []).hooks.map((entry) => entry.id)).toEqual(['plain-hook']);
      write(path.join(cwd, 'openspec', 'config.yaml'), 'schema: spec-driven\n');
      const hooks = scopeCapabilitiesView(cwd, {}, A, []).hooks;
      expect(hooks.map((entry) => entry.id)).toEqual(['spec-hook', 'plain-hook']);
      expect(hooks[0]?.tag).toBe('openspec');
    } finally {
      provideHookCapabilities(() => []);
    }
  });

  it('shows what Configure says, what this workspace says, and the result', () => {
    setDisabled('skill', 'project', ['only-here'], true);
    setScopeCapability(A, 'skill', 'project', 'only-here', 'on');
    setScopeCliMode(A, 'aws', 'disabled');
    invalidateSkills();
    const view = scopeCapabilitiesView(cwd, settingsWith({ aws: { mode: 'read-only' } }).cliTools, A, [awsTool]);
    const row = view.skills.find((entry) => entry.id === 'only-here');
    expect(row).toMatchObject({ inherited: 'off', override: 'on', effective: 'on' });
    expect(view.cli[0]).toMatchObject({ inheritedMode: 'read-only', overrideMode: 'disabled', mode: 'disabled' });
  });

  it('lists agents with their workspace answer', () => {
    invalidateAgents();
    setScopeCapability(A, 'agent', 'builtin', 'developer', 'off');
    const view = scopeCapabilitiesView(cwd, {}, A, []);
    const developer = view.agents.find((entry) => entry.id === 'developer');
    expect(developer).toMatchObject({ inherited: 'on', override: 'off', effective: 'off' });
    expect(listAgents(cwd, A).find((entry) => entry.id === 'developer')?.disabled ?? false).toBe(true);
    expect(listAgents(cwd, B).find((entry) => entry.id === 'developer')?.disabled ?? false).toBe(false);
  });
});

describe('the workspace route', () => {
  it('skips what this workspace does not have and keeps what it changed', () => {
    const result = applyScopeCapability({
      scopeId: A,
      scopePath: cwd,
      settings: settingsWith(),
      request: { kind: 'skill', ids: ['only-here', 'not-a-skill'], value: 'off' },
    });
    expect(result).toEqual({ changed: ['only-here'], skipped: ['not-a-skill'] });
    expect(resourceOn('skill', 'project', 'only-here', A)).toBe(false);
  });

  it('refuses an empty or wrongly typed request', () => {
    expect(() => applyScopeCapability({ scopeId: A, scopePath: cwd, settings: settingsWith(), request: { kind: 'skill', ids: [], value: 'off' } }))
      .toThrow(/at least one/);
    expect(() => applyScopeCapability({ scopeId: A, scopePath: cwd, settings: settingsWith(), request: { kind: 'cli', ids: ['aws'], value: 'on' as never } }))
      .toThrow(/off, read-only or read\/write/);
  });

  it('prunes an override whose resource is gone', () => {
    setScopeCapability(A, 'skill', 'project', 'deleted-skill', 'off');
    expect(scopeOverrideCount(A)).toBe(1);
    applyScopeCapability({ scopeId: A, scopePath: cwd, settings: settingsWith(), request: { kind: 'skill', ids: ['only-here'], value: 'off' } });
    expect(scopeOverrideCount(A)).toBe(1);
    expect(resourceOn('skill', 'project', 'deleted-skill', A)).toBe(true);
  });
});

describe('persistent skills', () => {
  const apply = (scopeId: string, value: 'on' | 'off' | null) =>
    applyScopeCapability({ scopeId, scopePath: cwd, settings: settingsWith(), request: { kind: 'skill-persistent', ids: ['only-here', 'not-a-skill'], value } });
  const persistentIn = (scopeId: string) => listSkills(cwd, scopeId).find((entry) => entry.name === 'only-here')?.persistent === true;

  it('follows Configure until a workspace says otherwise, and back on reset', () => {
    expect(persistentIn(A)).toBe(false);
    setSkillPersistent('project', ['only-here'], true);
    invalidateSkills();
    expect(persistentIn(A)).toBe(true);
    expect(apply(A, 'off')).toEqual({ changed: ['only-here'], skipped: ['not-a-skill'] });
    expect(persistentIn(A)).toBe(false);
    expect(persistentIn(B)).toBe(true);
    // A workspace that only changed this is overridden, and resets cleanly.
    expect(scopeOverrideCount(A)).toBe(1);
    const row = scopeCapabilitiesView(cwd, {}, A, []).skills.find((entry) => entry.id === 'only-here');
    expect(row).toMatchObject({ persistent: false, persistentInherited: true, persistentOverride: 'off' });
    apply(A, null);
    expect(persistentIn(A)).toBe(true);
    expect(scopeOverrideCount(A)).toBe(0);
    expect(fs.existsSync(scopeCapabilitiesFile(A))).toBe(false);
  });

  it('turns it on for one workspace without changing Configure, and keeps the on/off switch apart', () => {
    apply(A, 'on');
    expect(persistentIn(A)).toBe(true);
    expect(persistentIn(B)).toBe(false);
    expect(isSkillPersistent('project', 'only-here')).toBe(false);
    expect(resourceOn('skill', 'project', 'only-here', A)).toBe(true);
    setScopeCapability(A, 'skill', 'project', 'only-here', null);
    expect(persistentIn(A)).toBe(true);
  });

  it('forgets the mark of a skill that is removed, and prunes the override of one that is gone', () => {
    setSkillPersistent('project', ['only-here'], true);
    forget('skill', 'project', 'only-here');
    expect(isSkillPersistent('project', 'only-here')).toBe(false);
    setScopeSkillPersistent(A, 'project', 'deleted-skill', 'on');
    expect(scopeOverrideCount(A)).toBe(1);
    apply(A, 'on');
    expect(scopeOverrideCount(A)).toBe(1);
    expect(skillPersistent('project', 'deleted-skill', A)).toBe(false);
    // The skills' own overrides are a separate set: pruning one never touches the other.
    setScopeCapability(A, 'skill', 'copilot', 'cli-only', 'off');
    apply(A, 'off');
    expect(resourceOn('skill', 'copilot', 'cli-only', A)).toBe(false);
  });
});

describe('plugin MCP servers in a workspace', () => {
  it('groups them under their plugin, trusts on enable, and leaves the CLI list to the Copilot backend', () => {
    const home = path.join(root, 'copilot');
    process.env.COPILOT_HOME = home;
    write(path.join(home, 'installed-plugins', 'market', 'token-core', '.mcp.json'), JSON.stringify({
      mcpServers: {
        figma: { type: 'http', url: 'https://mcp.figma.com/mcp' },
        fetch: { command: 'fetch-mcp', disabled: true },
      },
    }));
    const row = () => scopeCapabilitiesView(cwd, {}, A, []).mcp.find((entry) => entry.id === 'figma')!;
    expect(row()).toMatchObject({ origin: 'plugin', group: 'Plugin · token-core', inherited: 'on', trusted: false, effective: 'on' });
    expect(scopeCapabilitiesView(cwd, {}, A, []).mcp.find((entry) => entry.id === 'fetch')).toMatchObject({ inherited: 'off', effective: 'off' });
    applyScopeCapability({ scopeId: A, scopePath: cwd, settings: settingsWith(), request: { kind: 'mcp', ids: ['figma'], value: 'on' } });
    expect(row()).toMatchObject({ trusted: true, override: 'on', effective: 'on' });
    const snapshot = capabilitySnapshot(cwd, {}, A, [], { available: true, skills: [], mcp: [{ name: 'figma', group: 'Plugin · token-core', enabled: true }] } as never);
    expect(snapshot.mcp.map((entry) => entry.name)).toEqual(['figma']);
    expect(snapshot.mcp.find((entry) => entry.name === 'figma')).toMatchObject({ origin: 'Plugin · token-core', copilotCli: true });
    const own = capabilitySnapshot(cwd, {}, A, [], null).mcp.find((entry) => entry.name === 'figma');
    expect(own).toMatchObject({ origin: 'Plugin · token-core', enabled: true });
  });
});

describe("the Copilot CLI's own skills and MCP servers", () => {
  const list = { skills: [], mcp: [{ name: 'kubernetes', enabled: true }, { name: 'jira-cli', enabled: false }] } as never;
  const apply = (ids: string[], value: 'on' | 'off' | null) =>
    applyScopeCapability({ scopeId: A, scopePath: cwd, settings: settingsWith({}, 'copilot'), copilotList: list, request: { kind: 'mcp', ids, value } });

  it('switches a server off in one workspace and back to global', () => {
    expect(apply(['kubernetes'], 'off').changed).toEqual(['kubernetes']);
    expect(scopeCopilotOff('mcp', A)).toEqual(['kubernetes']);
    expect(scopeCopilotOff('mcp', B)).toEqual([]);
    apply(['kubernetes'], 'on');
    expect(scopeCopilotOff('mcp', A)).toEqual([]);
  });

  it('cannot switch on what the CLI has off', () => {
    expect(apply(['jira-cli'], 'on').skipped).toEqual(['jira-cli']);
  });

  it('keeps the overrides when the CLI list cannot be read', () => {
    apply(['kubernetes'], 'off');
    applyScopeCapability({ scopeId: A, scopePath: cwd, settings: settingsWith({}, 'copilot'), copilotList: null, request: { kind: 'skill', ids: ['only-here'], value: 'off' } });
    expect(scopeCopilotOff('mcp', A)).toEqual(['kubernetes']);
  });

  it('finds the server a tool belongs to', () => {
    expect(mcpServerOfTool('kubernetes-pods_list', ['kube', 'kubernetes'])).toBe('kubernetes');
    expect(mcpServerOfTool('mcp__kubernetes__pods_list', ['kubernetes'])).toBe('kubernetes');
    expect(mcpServerOfTool('powershell', ['kubernetes'])).toBeNull();
  });
});