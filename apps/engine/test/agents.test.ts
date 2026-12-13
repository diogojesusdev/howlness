import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { agentMarkdown, invalidateAgents, listAgents, readAgent, revertAgent, saveAgent } from '../src/agents.js';

let root = '';
let cwd = '';

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

const agent = (name: string, description = 'does a thing', body = 'Do the thing.') =>
  `---\nname: ${name}\ndescription: ${description}\nmodel: openrouter/example\ntools: ["read", "grep", "execute"]\n---\n\n${body}\n`;

beforeEach(() => {
  root = tempDir('agents-');
  cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  invalidateAgents();
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(root, { recursive: true, force: true });
  invalidateAgents();
});

describe('agent library', () => {
  it('lists the howlness agents as builtins', () => {
    const agents = listAgents(cwd);
    expect(agents.find((entry) => entry.id === 'default')?.origin).toBe('builtin');
    expect(agents.find((entry) => entry.id === 'code-reviewer')?.editable).toBe(true);
  });

  it('reads a user .agent.md file and maps Copilot tool names', () => {
    write(path.join(root, 'data', 'agents', 'local-coder.agent.md'), agent('Local coder'));
    const found = listAgents(cwd).find((entry) => entry.id === 'local-coder');
    expect(found?.origin).toBe('user');
    expect(found?.name).toBe('Local coder');
    expect(found?.model).toBe('openrouter/example');
    expect(found?.tools).toEqual(['read', 'grep', 'bash']);
    expect(found?.systemPromptAppend).toBe('Do the thing.');
  });

  it('keeps project agents separate from builtins and user agents', () => {
    write(path.join(cwd, '.github', 'agents', 'security-auditor.agent.md'), agent('Security auditor'));
    const found = listAgents(cwd).find((entry) => entry.id === 'project:security-auditor');
    expect(found?.origin).toBe('project');
    expect(found?.name).toBe('Security auditor');
  });

  it('caches the agents of each folder apart from the others', () => {
    // Worktree sessions live in their own folders, so one shared cache entry was rewritten by the next session in the
    // list: every state read then rescanned a folder per session.
    const other = path.join(root, 'other-repo');
    write(path.join(other, '.github', 'agents', 'only-here.agent.md'), agent('Only here'));
    const first = listAgents(cwd);
    const second = listAgents(other);
    expect(second.some((entry) => entry.id === 'project:only-here')).toBe(true);
    expect(first.some((entry) => entry.id === 'project:only-here')).toBe(false);
    // Both folders keep their own cached list: asking for the first again does not rescan and does not hand back the
    // second folder's agents.
    expect(listAgents(cwd)).toBe(first);
    expect(listAgents(other)).toBe(second);
  });

  it('edits a builtin as a user copy and reverts to the embedded version', () => {
    const builtin = readAgent(cwd, 'code-reviewer');
    saveAgent({ cwd, id: 'code-reviewer', content: agent('Code reviewer', 'my reviewer'), target: 'user' });
    const edited = listAgents(cwd).find((entry) => entry.id === 'code-reviewer');
    expect(edited?.origin).toBe('user');
    expect(edited?.overridesBuiltin).toBe(true);
    expect(readAgent(cwd, 'code-reviewer').content).toContain('my reviewer');

    expect(revertAgent('code-reviewer')).toBe(true);
    const restored = listAgents(cwd).find((entry) => entry.id === 'code-reviewer');
    expect(restored?.origin).toBe('builtin');
    expect(readAgent(cwd, 'code-reviewer').content).toBe(agentMarkdown(restored!));
    expect(builtin.content).toContain('senior code reviewer');
  });

  it('creates a user agent from Markdown and edits it in place', () => {
    saveAgent({ cwd, content: agent('My Agent', 'first'), target: 'user' });
    const created = listAgents(cwd).find((entry) => entry.name === 'My Agent');
    expect(created?.id).toBe('my-agent');
    expect(created?.origin).toBe('user');
    saveAgent({ cwd, id: 'my-agent', content: agent('My Agent', 'second'), target: 'user' });
    expect(readAgent(cwd, 'my-agent').content).toContain('second');
  });

  it('refuses to create two agents with the same id', () => {
    saveAgent({ cwd, content: agent('My Agent'), target: 'user' });
    expect(() => saveAgent({ cwd, content: agent('My Agent'), target: 'user' })).toThrow(/already exists/i);
  });
});
