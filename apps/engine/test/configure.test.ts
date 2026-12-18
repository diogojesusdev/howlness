import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { deleteAgent, invalidateAgents, listAgents } from '../src/agents.js';
import { copilotResourceStatus } from '../src/copilot/resources.js';
import { deleteMcpServer, listMcpServers, sessionMcpConfig, toggleMcpServer } from '../src/mcp.js';
import { toggleResources } from '../src/resource-toggle.js';
import { disabledSkillFiles, deleteSkill, forceSkillPrompt, invalidateSkills, listSkills } from '../src/skills.js';

let root = '';
let cwd = '';
let home = '';

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

const skill = (name: string) => `---\nname: ${name}\ndescription: does ${name}\n---\n\n# ${name}\n`;
const agent = (name: string) => `---\nname: ${name}\ndescription: is ${name}\n---\n\nYou are ${name}.\n`;

beforeEach(() => {
  root = tempDir('configure-');
  cwd = path.join(root, 'repo');
  home = path.join(root, 'copilot');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  process.env.COPILOT_HOME = home;
  write(path.join(home, 'skills', 'cop-one', 'SKILL.md'), skill('cop-one'));
  write(path.join(home, 'skills', 'cop-two', 'SKILL.md'), skill('cop-two'));
  write(path.join(home, 'agents', 'cop-agent.agent.md'), agent('Cop Agent'));
  write(path.join(home, 'agents', 'archive.zip'), 'not an agent');
  write(path.join(home, 'mcp-config.json'), JSON.stringify({
    mcpServers: { 'cop-mcp': { command: 'node', args: ['server.js'] }, 'cop-two': { url: 'https://example.com/mcp' } },
  }));
  write(path.join(home, 'settings.json'), JSON.stringify({ disabledSkills: ['cop-two'], disabledMcpServers: ['cop-two'] }));
  invalidateSkills();
  invalidateAgents();
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  process.env.COPILOT_HOME = path.join(root, 'no-copilot-home');
  fs.rmSync(root, { recursive: true, force: true });
  invalidateSkills();
  invalidateAgents();
});

describe('Copilot CLI discovery', () => {
  it('counts what the CLI folder holds, and says so when it is missing', () => {
    expect(copilotResourceStatus()).toMatchObject({ found: true, skills: 2, agents: 1, mcp: 2 });
    process.env.COPILOT_HOME = path.join(root, 'nope');
    expect(copilotResourceStatus()).toMatchObject({ found: false, skills: 0, agents: 0, mcp: 0 });
  });

  it('lists Copilot skills, agents and servers under their own origin', () => {
    expect(listSkills(cwd).find((entry) => entry.name === 'cop-one')?.origin).toBe('copilot');
    const agents = listAgents(cwd);
    expect(agents.find((entry) => entry.id === 'copilot:cop-agent')?.origin).toBe('copilot');
    expect(agents.some((entry) => entry.id.includes('archive'))).toBe(false);
    expect(listMcpServers(cwd).find((entry) => entry.name === 'cop-mcp')?.origin).toBe('copilot');
  });

  it('also lists the agents of installed Copilot plugins, and the personal one wins a clash', () => {
    write(path.join(home, 'installed-plugins', 'market', 'tools', 'agents', 'plug-agent.agent.md'), agent('Plug Agent'));
    write(path.join(home, 'installed-plugins', 'market', 'tools', 'agents', 'cop-agent.agent.md'), agent('Other'));
    invalidateAgents();
    const found = listAgents(cwd).filter((entry) => entry.origin === 'copilot');
    expect(found.map((entry) => entry.id).sort()).toEqual(['copilot:cop-agent', 'copilot:plug-agent']);
    expect(found.find((entry) => entry.id === 'copilot:cop-agent')?.name).toBe('Cop Agent');
    expect(() => deleteAgent(cwd, 'copilot:plug-agent')).toThrow(/outside the library folders/);
  });

  it('starts from the CLI\'s own disabled lists, once', () => {
    expect(listSkills(cwd).find((entry) => entry.name === 'cop-two')?.disabled).toBe(true);
    expect(listSkills(cwd).find((entry) => entry.name === 'cop-one')?.disabled).toBeUndefined();
    expect(listMcpServers(cwd).find((entry) => entry.name === 'cop-two')?.enabled).toBe(false);
    // The CLI enabling it again later does not change howlness's choice.
    write(path.join(home, 'settings.json'), JSON.stringify({ disabledSkills: [], disabledMcpServers: [] }));
    invalidateSkills();
    expect(listSkills(cwd).find((entry) => entry.name === 'cop-two')?.disabled).toBe(true);
  });

  it('switches Copilot agents off in the CLI\'s settings and leaves the rest of the files alone', () => {
    const settings = JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8'));
    const mcp = fs.readFileSync(path.join(home, 'mcp-config.json'), 'utf8');
    toggleResources({ kind: 'skill', all: true, origin: 'copilot', disabled: true, cwd });
    toggleResources({ kind: 'agent', all: true, origin: 'copilot', disabled: true, cwd });
    toggleResources({ kind: 'mcp', all: true, origin: 'copilot', disabled: true, cwd });
    // Skills and MCP servers switch through the `copilot` CLI (the toggle route), agents in settings.json.
    expect(JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8')))
      .toEqual({ ...settings, subagents: { disabledSubagents: ['Cop Agent'] } });
    expect(fs.readFileSync(path.join(home, 'mcp-config.json'), 'utf8')).toBe(mcp);
  });

  it('lets a user or project server win over a Copilot server of the same name', () => {
    write(path.join(root, 'data', 'mcp.json'), JSON.stringify({ mcpServers: { 'cop-mcp': { command: 'mine' } } }));
    const entry = listMcpServers(cwd).find((server) => server.name === 'cop-mcp');
    expect(entry?.origin).toBe('user');
    expect(entry?.summary).toContain('mine');
  });
});

describe('enable and disable', () => {
  it('switches a whole Copilot group off and on, and nothing else', () => {
    write(path.join(root, 'data', 'skills', 'mine', 'SKILL.md'), skill('mine'));
    const off = toggleResources({ kind: 'skill', all: true, origin: 'copilot', disabled: true, cwd });
    expect(off.changed).toEqual(['cop-one']); // cop-two was already off
    const skills = listSkills(cwd);
    expect(skills.filter((entry) => entry.origin === 'copilot').every((entry) => entry.disabled)).toBe(true);
    expect(skills.find((entry) => entry.name === 'mine')?.disabled).toBeUndefined();
    const on = toggleResources({ kind: 'skill', all: true, origin: 'copilot', disabled: false, cwd });
    expect(on.changed.sort()).toEqual(['cop-one', 'cop-two']);
    expect(listSkills(cwd).some((entry) => entry.disabled && !entry.optIn)).toBe(false);
  });

  it('keeps disabled skills listed but out of prompts and the loader filter', () => {
    toggleResources({ kind: 'skill', ids: ['cop-one'], disabled: true, cwd });
    const files = disabledSkillFiles(cwd);
    expect([...files].some((file) => file.includes('cop-one'))).toBe(true);
    expect(forceSkillPrompt(cwd, ['cop-one'])).toBe('');
    expect(forceSkillPrompt(cwd, ['cop-two'])).toBe('');
    toggleResources({ kind: 'skill', ids: ['cop-one'], disabled: false, cwd });
    expect(forceSkillPrompt(cwd, ['cop-one'])).toContain('cop-one');
  });

  it('flags a disabled agent and keeps it listed', () => {
    toggleResources({ kind: 'agent', ids: ['copilot:cop-agent'], disabled: true, cwd });
    expect(listAgents(cwd).find((entry) => entry.id === 'copilot:cop-agent')?.disabled).toBe(true);
  });

  it('refuses to switch off or remove howlness\'s own resources', () => {
    const skillResult = toggleResources({ kind: 'skill', ids: ['ui-check'], disabled: true, cwd });
    expect(skillResult.changed).toEqual([]);
    expect(skillResult.skipped).toEqual(['ui-check']);
    expect(listSkills(cwd).find((entry) => entry.name === 'ui-check')?.disabled).toBeUndefined();
    const agentResult = toggleResources({ kind: 'agent', ids: ['default'], disabled: true, cwd });
    expect(agentResult.changed).toEqual([]);
    expect(() => deleteSkill(cwd, 'ui-check')).toThrow();
    expect(() => deleteAgent(cwd, 'default')).toThrow();
  });

  it('keeps a disabled Copilot server out of a session, and turning it on trusts it', () => {
    expect(sessionMcpConfig(cwd).servers.find((server) => server.name === 'cop-mcp')?.enabled).toBe(false);
    toggleMcpServer(cwd, 'cop-mcp', true);
    expect(sessionMcpConfig(cwd).servers.find((server) => server.name === 'cop-mcp')?.enabled).toBe(true);
    toggleMcpServer(cwd, 'cop-mcp', false);
    const info = listMcpServers(cwd).find((server) => server.name === 'cop-mcp');
    expect(info?.enabled).toBe(false);
    expect(info?.disabled).toBe(true);
  });

  it('removes a Copilot resource only when asked, and forgets its switch', () => {
    deleteSkill(cwd, 'cop-one');
    expect(fs.existsSync(path.join(home, 'skills', 'cop-one'))).toBe(false);
    deleteAgent(cwd, 'copilot:cop-agent');
    expect(fs.existsSync(path.join(home, 'agents', 'cop-agent.agent.md'))).toBe(false);
    deleteMcpServer(cwd, 'cop-mcp');
    expect(JSON.parse(fs.readFileSync(path.join(home, 'mcp-config.json'), 'utf8')).mcpServers['cop-mcp']).toBeUndefined();
    expect(fs.existsSync(path.join(home, 'agents', 'archive.zip'))).toBe(true);
  });
});

describe('opt-in built-in skills', () => {
  it('ships optional CLI and PR skills switched off, and lets the user switch them on and off', () => {
    const state = () => Object.fromEntries(listSkills(cwd).filter((entry) => entry.optIn).map((entry) => [entry.name, Boolean(entry.disabled)]));
    expect(state()).toEqual({ aws: true, github: true, kubernetes: true, 'pr-description': true });
    expect(disabledSkillFiles(cwd).size).toBeGreaterThanOrEqual(4);
    // Everything else built in stays on, and cannot be switched.
    expect(listSkills(cwd).find((entry) => entry.name === 'ui-check')?.disabled).toBeFalsy();
    expect(toggleResources({ kind: 'skill', ids: ['ui-check'], disabled: true, cwd }).skipped).toEqual(['ui-check']);

    expect(toggleResources({ kind: 'skill', ids: ['kubernetes'], disabled: false, cwd }).changed).toEqual(['kubernetes']);
    expect(state()).toEqual({ aws: true, github: true, kubernetes: false, 'pr-description': true });
    expect(forceSkillPrompt(cwd, ['kubernetes'])).toContain('kubectl');
    expect(toggleResources({ kind: 'skill', ids: ['kubernetes'], disabled: true, cwd }).changed).toEqual(['kubernetes']);
    expect(state().kubernetes).toBe(true);
    expect(forceSkillPrompt(cwd, ['kubernetes'])).toBe('');
  });

  it('writes skills that name the CLI modes and do not ask for secrets', () => {
    for (const name of ['kubernetes', 'aws', 'github']) {
      const text = readSkillText(name);
      expect(text).toMatch(/read-only/);
      expect(text).toMatch(/Capabilities → CLI tools/);
      expect(text.length).toBeLessThan(4500);
    }
  });
});

function readSkillText(name: string): string {
  return fs.readFileSync(listSkills(cwd).find((entry) => entry.name === name)!.path, 'utf8');
}
