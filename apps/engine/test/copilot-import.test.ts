import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { invalidateAgents, listAgents } from '../src/agents.js';
import { importFromCopilot } from '../src/copilot/import.js';
import { listMcpServers, restoreMcpServer, revertMcpServer, saveMcpServer } from '../src/mcp.js';
import { invalidateSkills, listSkills, readSkill, restoreSkill, revertSkill, saveSkill } from '../src/skills.js';

let root: string;
let home: string;
const saved = { copilot: process.env.COPILOT_HOME, data: process.env.HOWLNESS_DATA_DIR };

beforeEach(() => {
  root = tempDir('copilot-import-');
  home = path.join(root, 'copilot');
  process.env.COPILOT_HOME = home;
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  invalidateSkills();
  invalidateAgents();
  fs.mkdirSync(path.join(home, 'skills', 'demo', 'refs'), { recursive: true });
  fs.writeFileSync(path.join(home, 'skills', 'demo', 'SKILL.md'), '---\nname: demo\ndescription: A demo skill\n---\nBody\n');
  fs.writeFileSync(path.join(home, 'skills', 'demo', 'refs', 'a.md'), 'ref');
  fs.mkdirSync(path.join(home, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(home, 'agents', 'helper.agent.md'), '---\nname: helper\ndescription: Helps\n---\nDo things\n');
  fs.writeFileSync(path.join(home, 'mcp-config.json'), JSON.stringify({ mcpServers: { echo: { type: 'local', command: 'node', args: ['x.js'], tools: ['*'] } } }));
});

afterEach(() => {
  for (const [key, value] of [['COPILOT_HOME', saved.copilot], ['HOWLNESS_DATA_DIR', saved.data]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
  invalidateSkills();
  invalidateAgents();
});

describe('importFromCopilot', () => {
  it('copies skills with their files, and skips them the second time', () => {
    const first = importFromCopilot({ kind: 'skills' });
    expect(first.outcomes.map((o) => [o.name, o.status])).toEqual([['demo', 'added']]);
    invalidateSkills();
    expect(listSkills('').some((skill) => skill.name === 'demo' && skill.origin === 'user')).toBe(true);
    expect(importFromCopilot({ kind: 'skills' }).outcomes[0]!.status).toBe('conflict');
    expect(importFromCopilot({ kind: 'skills', overwrite: true }).outcomes[0]!.status).toBe('replaced');
  });

  it('copies agents', () => {
    expect(importFromCopilot({ kind: 'agents' }).outcomes.map((o) => o.status)).toEqual(['added']);
    invalidateAgents();
    expect(listAgents('').some((agent) => agent.id === 'helper' && agent.origin === 'user')).toBe(true);
  });

  it('copies MCP servers into the user library', () => {
    expect(importFromCopilot({ kind: 'mcp' }).outcomes.map((o) => [o.name, o.status])).toEqual([['echo', 'added']]);
    expect(listMcpServers('').some((server) => server.name === 'echo' && server.origin === 'user')).toBe(true);
  });

  it('reports a missing Copilot CLI folder', () => {
    fs.rmSync(home, { recursive: true, force: true });
    expect(() => importFromCopilot({ kind: 'skills' })).toThrow(/No Copilot CLI/);
    expect(() => importFromCopilot({ kind: 'mcp' })).toThrow(/No Copilot CLI/);
  });
});

describe('editing Copilot resources in place', () => {
  const skillFile = () => path.join(home, 'skills', 'demo', 'SKILL.md');

  it('reverts a skill to its original text and restores the edit', () => {
    const original = fs.readFileSync(skillFile(), 'utf8');
    const edited = '---\nname: demo\ndescription: A demo skill\n---\nChanged\n';
    saveSkill({ cwd: '', name: 'demo', content: edited });
    expect(fs.readFileSync(skillFile(), 'utf8')).toBe(edited);
    expect(readSkill('', 'demo').edit).toMatchObject({ edited: true, canRestore: false });

    expect(revertSkill('demo')).toBe(true);
    expect(fs.readFileSync(skillFile(), 'utf8')).toBe(original);
    expect(readSkill('', 'demo').edit).toMatchObject({ edited: false, canRestore: true });

    expect(restoreSkill('demo')).toBe(true);
    expect(fs.readFileSync(skillFile(), 'utf8')).toBe(edited);
  });

  it('edits a Copilot MCP server in its own file, keeping fields howlness does not model', () => {
    const file = path.join(home, 'mcp-config.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.mcpServers.echo.extra = 'kept';
    fs.writeFileSync(file, JSON.stringify(raw));

    saveMcpServer({ cwd: '', name: 'echo', config: { type: 'local', command: 'node', args: ['y.js'], tools: ['*'] } });
    const echo = () => JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.echo;
    expect(echo()).toMatchObject({ args: ['y.js'], extra: 'kept' });
    expect(listMcpServers('').find((server) => server.name === 'echo')).toMatchObject({ origin: 'copilot', edit: { edited: true } });

    revertMcpServer('', 'echo');
    expect(echo().args).toEqual(['x.js']);
    restoreMcpServer('', 'echo');
    expect(echo().args).toEqual(['y.js']);
  });
});
