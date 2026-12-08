import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { forceSkillPrompt, installSkillFromGithub, invalidateSkills, listSkills, readSkill, revertSkill, saveSkill, skillPaths } from '../src/skills.js';

let root = '';
let cwd = '';

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

const skill = (name: string, description = 'does a thing') =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nDo the thing.\n`;

beforeEach(() => {
  root = tempDir('skills-');
  cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  invalidateSkills();
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(root, { recursive: true, force: true });
  invalidateSkills();
});

describe('skill library', () => {
  it('ships howlness skills as builtins', () => {
    const skills = listSkills(cwd);
    const verify = skills.find((entry) => entry.name === 'howlness-verify');
    expect(verify?.origin).toBe('builtin');
    expect(verify?.editable).toBe(true);
    expect(skillPaths(cwd).some((dir) => dir.includes('.builtin'))).toBe(true);
  });

  it('finds project skills in the Copilot and Agent Skills folders', () => {
    write(path.join(cwd, '.github', 'skills', 'from-copilot', 'SKILL.md'), skill('from-copilot'));
    write(path.join(cwd, '.claude', 'skills', 'from-claude', 'SKILL.md'), skill('from-claude'));
    write(path.join(cwd, '.agents', 'skills', 'from-agents', 'SKILL.md'), skill('from-agents'));
    write(path.join(cwd, '.pi', 'skills', 'from-pi', 'SKILL.md'), skill('from-pi'));
    const names = listSkills(cwd).map((entry) => entry.name);
    expect(names).toEqual(expect.arrayContaining(['from-copilot', 'from-claude', 'from-agents', 'from-pi']));
    expect(listSkills(cwd).find((entry) => entry.name === 'from-copilot')?.origin).toBe('project');
  });

  it('lets a project skill shadow a user skill with the same name', () => {
    write(path.join(root, 'data', 'skills', 'shared', 'SKILL.md'), skill('shared', 'user version'));
    write(path.join(cwd, '.github', 'skills', 'shared', 'SKILL.md'), skill('shared', 'project version'));
    const shared = listSkills(cwd).filter((entry) => entry.name === 'shared');
    expect(shared).toHaveLength(1);
    expect(shared[0]!.origin).toBe('project');
    expect(shared[0]!.description).toBe('project version');
  });

  it('keeps a user copy of a builtin and reverts to the embedded version', () => {
    saveSkill({ cwd, name: 'howlness-verify', content: skill('howlness-verify', 'my version'), target: 'user' });
    const edited = listSkills(cwd).find((entry) => entry.name === 'howlness-verify');
    expect(edited?.origin).toBe('user');
    expect(edited?.overridesBuiltin).toBe(true);
    expect(readSkill(cwd, 'howlness-verify').content).toContain('my version');

    expect(revertSkill('howlness-verify')).toBe(true);
    const builtin = listSkills(cwd).find((entry) => entry.name === 'howlness-verify');
    expect(builtin?.origin).toBe('builtin');
    expect(builtin?.overridesBuiltin).toBeUndefined();
  });

  it('writes a new skill to the user library and edits it in place', () => {
    saveSkill({ cwd, content: skill('my-skill', 'first'), target: 'user' });
    expect(readSkill(cwd, 'my-skill').origin).toBe('user');
    saveSkill({ cwd, name: 'my-skill', content: skill('my-skill', 'second'), target: 'user' });
    expect(readSkill(cwd, 'my-skill').content).toContain('second');
  });

  it('refuses a skill whose frontmatter name changes while editing', () => {
    saveSkill({ cwd, content: skill('mine'), target: 'user' });
    expect(() => saveSkill({ cwd, name: 'mine', content: skill('other'), target: 'user' })).toThrow(/cannot change/i);
  });

  it('turns selected skills into the skill blocks PI understands', () => {
    saveSkill({ cwd, content: skill('one', 'first skill'), target: 'user' });
    saveSkill({ cwd, content: skill('two', 'second skill'), target: 'user' });
    const prompt = forceSkillPrompt(cwd, ['one', 'two']);
    expect(prompt.match(/<skill name="/g)).toHaveLength(2);
    expect(prompt).toContain('<skill name="one"');
    expect(prompt).toContain('References are relative to');
    expect(prompt).toContain('Do the thing.');
    expect(prompt).not.toContain('description: first skill');
  });

  it('ignores a selected skill that is no longer available', () => {
    expect(forceSkillPrompt(cwd, ['deleted-skill'])).toBe('');
  });

  it('installs a skill folder from GitHub and protects an existing one', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      const value = String(url);
      if (value.startsWith('https://api.github.com/repos/o/r/contents/skills/demo')) {
        return new Response(JSON.stringify([
          { type: 'file', name: 'SKILL.md', path: 'skills/demo/SKILL.md', size: 80, download_url: 'https://raw.githubusercontent.com/o/r/main/skills/demo/SKILL.md' },
          { type: 'file', name: 'run.sh', path: 'skills/demo/scripts/run.sh', size: 5, download_url: 'https://raw.githubusercontent.com/o/r/main/skills/demo/scripts/run.sh' },
        ]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (value.endsWith('/SKILL.md')) return new Response(skill('installed', 'from github'), { status: 200 });
      return new Response('echo hi\n', { status: 200 });
    }));
    const installed = await installSkillFromGithub({ cwd, url: 'https://github.com/o/r/tree/main/skills/demo', target: 'user' });
    expect(installed.name).toBe('installed');
    expect(fs.existsSync(path.join(root, 'data', 'skills', 'installed', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'data', 'skills', 'installed', 'scripts', 'run.sh'))).toBe(true);
    await expect(installSkillFromGithub({ cwd, url: 'https://github.com/o/r/tree/main/skills/demo', target: 'user' }))
      .rejects.toThrow(/already exists/i);
    const replaced = await installSkillFromGithub({ cwd, url: 'https://github.com/o/r/tree/main/skills/demo', target: 'user', overwrite: true });
    expect(replaced.replaced).toBe(true);
  });
});
