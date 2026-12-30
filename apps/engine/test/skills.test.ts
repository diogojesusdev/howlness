import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { allSkills, disabledSkillFiles, forceSkillPrompt, installSkillFromGithub, invalidateSkills, listSkills, persistentSkillNames, persistentSkillPrompt, readSkill, rememberCliSkills, restoreSkill, revertSkill, saveSkill, skillPaths, skillRead } from '../src/skills.js';
import { setScopeCapability, setScopeSkillPersistent } from '../src/capability-scope.js';
import { setDisabled } from '../src/resource-state.js';
import { withPersistentState } from '../src/copilot/cli-resources.js';
import { setSkillsPersistent } from '../src/resource-toggle.js';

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
  vi.stubEnv('COPILOT_HOME', path.join(root, 'copilot'));
  invalidateSkills();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(root, { recursive: true, force: true });
  invalidateSkills();
});

describe('skill library', () => {
  it('ships howlness skills as builtins', () => {
    const skills = listSkills(cwd);
    const verify = skills.find((entry) => entry.name === 'ui-check');
    expect(verify?.origin).toBe('builtin');
    expect(verify?.editable).toBe(true);
    expect(skillPaths(cwd).some((dir) => dir.includes('.builtin'))).toBe(true);
  });

  it('ships the PR review skills as builtins, adapted to howlness', () => {
    const skills = listSkills(cwd);
    for (const name of ['pr-review', 'pr-comment-triage']) {
      const found = skills.find((entry) => entry.name === name);
      expect(found?.origin).toBe('builtin');
      const body = fs.readFileSync(found!.path, 'utf8');
      expect(body).toMatch(/gh api repos\/<owner>\/<repo>\/pulls\/<n>\/comments/);
    }
    // Reviewer sessions get the skill forced into their first prompt.
    expect(forceSkillPrompt(cwd, ['pr-review'])).toContain('## Review template');
    const prReview = fs.readFileSync(listSkills(cwd).find((entry) => entry.name === 'pr-review')!.path, 'utf8');
    // The chat reply prints the full review unless the caller explicitly asks for a short summary.
    expect(prReview).toMatch(/print the full review in your chat reply as well/);
    expect(prReview).toMatch(/unless the caller explicitly asks for a short summary/);
    expect(prReview).not.toMatch(/Do not paste the whole review into the chat/);
  });

  it('ships the PR writer with its template and Mermaid guide, without company-specific settings', () => {
    const found = listSkills(cwd).find((entry) => entry.name === 'pr-description');
    expect(found?.origin).toBe('builtin');
    const body = fs.readFileSync(found!.path, 'utf8');
    expect(body).toMatch(/gh pr create --base <base>/);
    expect(body).toMatch(/docs\/PR-TEMPLATE\.md/);
    const references = ['docs/PR-TEMPLATE.md', 'docs/MERMAID.md'];
    for (const reference of references) {
      const content = fs.readFileSync(path.join(path.dirname(found!.path), reference), 'utf8');
      expect(content.length).toBeGreaterThan(0);
      for (const key of content.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? []) expect(key.startsWith('PROJ-')).toBe(true);
    }
    expect(body).not.toMatch(/Jira/i);
    for (const key of body.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? []) expect(key.startsWith('PROJ-')).toBe(true);
  });

  it('enables UI/UX craft by default and refreshes all its supporting files', () => {
    const dir = path.join(root, 'data', '.builtin', 'skills', 'ui-ux-craft');
    write(path.join(dir, 'PATTERNS.md'), 'outdated bundled reference');
    const found = listSkills(cwd).find((entry) => entry.name === 'ui-ux-craft')!;
    expect(found.origin).toBe('builtin');
    expect(found.disabled).toBeUndefined();
    const body = fs.readFileSync(found.path, 'utf8');
    for (const reference of ['PATTERNS.md', 'RUBRIC.md', 'audit.js']) {
      expect(body).toContain(reference);
      const content = fs.readFileSync(path.join(dir, reference), 'utf8');
      expect(content).not.toContain('outdated bundled reference');
      expect(content.length).toBeGreaterThan(0);
    }
    expect(forceSkillPrompt(cwd, ['ui-ux-craft'])).toContain('## 5. Critique');
  });

  it('defaults the PR writer off outside recognized OpenSpec stores', () => {
    for (const folder of [cwd, path.join(root, 'specs'), path.join(root, 'product-specs')]) {
      write(path.join(folder, 'openspec', 'config.yaml'), 'schema: spec-driven\n');
      const found = listSkills(folder).find((entry) => entry.name === 'pr-description')!;
      expect(found.disabled).toBe(true);
      expect(disabledSkillFiles(folder).has(found.path)).toBe(true);
      expect(forceSkillPrompt(folder, ['pr-description'])).toBe('');
    }
  });

  it('enables the PR writer in stores and respects workspace and global choices', () => {
    write(path.join(cwd, 'openspec', 'config.yaml'), 'schema: spec-driven\n');
    write(path.join(cwd, '.openspec-store', 'store.yaml'), 'id: planning-store\n');
    const writer = () => listSkills(cwd, 'store-scope').find((entry) => entry.name === 'pr-description')!;
    expect(writer().disabled).toBeUndefined();
    expect(disabledSkillFiles(cwd, 'store-scope').has(writer().path)).toBe(false);
    expect(forceSkillPrompt(cwd, ['pr-description'], 'store-scope')).toContain('# PR Title and Description Writing');

    setScopeCapability('store-scope', 'skill', 'builtin', 'pr-description', 'off');
    invalidateSkills();
    expect(writer().disabled).toBe(true);
    expect(forceSkillPrompt(cwd, ['pr-description'], 'store-scope')).toBe('');
    setScopeCapability('store-scope', 'skill', 'builtin', 'pr-description', null);
    setDisabled('skill', 'builtin', ['pr-description'], true);
    invalidateSkills();
    expect(writer().disabled).toBe(true);
    setScopeCapability('store-scope', 'skill', 'builtin', 'pr-description', 'on');
    invalidateSkills();
    expect(writer().disabled).toBeUndefined();

    setDisabled('skill', 'builtin', ['pr-description'], false);
    invalidateSkills();
    expect(listSkills(path.join(root, 'ordinary')).find((entry) => entry.name === 'pr-description')?.disabled).toBeUndefined();
  });

  it('keeps companion references available when editing, reverting and restoring a builtin', () => {
    const builtin = readSkill(cwd, 'ui-ux-craft');
    saveSkill({ cwd, name: builtin.name, content: builtin.content.replace('## 1. Ground', '## 1. My house style'), target: 'user' });
    const edited = listSkills(cwd).find((entry) => entry.name === builtin.name)!;
    const reference = path.join(path.dirname(edited.path), 'PATTERNS.md');
    expect(fs.existsSync(reference)).toBe(true);
    write(reference, 'my customized patterns');
    saveSkill({ cwd, name: builtin.name, content: builtin.content, target: 'user' });
    expect(fs.readFileSync(reference, 'utf8')).toBe('my customized patterns');
    expect(revertSkill(builtin.name)).toBe(true);
    expect(restoreSkill(builtin.name)).toBe(true);
    expect(fs.existsSync(reference)).toBe(true);
    expect(fs.existsSync(path.join(path.dirname(reference), 'audit.js'))).toBe(true);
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
    saveSkill({ cwd, name: 'ui-check', content: skill('ui-check', 'my version'), target: 'user' });
    const edited = listSkills(cwd).find((entry) => entry.name === 'ui-check');
    expect(edited?.origin).toBe('user');
    expect(edited?.overridesBuiltin).toBe(true);
    expect(readSkill(cwd, 'ui-check').content).toContain('my version');

    expect(revertSkill('ui-check')).toBe(true);
    const builtin = listSkills(cwd).find((entry) => entry.name === 'ui-check');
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
    expect(fs.existsSync(path.join(root, 'data', 'home', 'customize', 'skills', 'installed', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'data', 'home', 'customize', 'skills', 'installed', 'scripts', 'run.sh'))).toBe(true);
    await expect(installSkillFromGithub({ cwd, url: 'https://github.com/o/r/tree/main/skills/demo', target: 'user' }))
      .rejects.toThrow(/already exists/i);
    const replaced = await installSkillFromGithub({ cwd, url: 'https://github.com/o/r/tree/main/skills/demo', target: 'user', overwrite: true });
    expect(replaced.replaced).toBe(true);
  });
});

/**
 * A skill counts as used the moment the agent opens its `SKILL.md`: PI lists the
 * skills in the prompt and leaves the choice of reading one to the agent, so the
 * read is what a session's skill history records.
 */
describe('skill reads', () => {
  it('recognises the read of a project skill file, absolute or relative', () => {
    const file = path.join(cwd, '.github', 'skills', 'release-notes', 'SKILL.md');
    write(file, skill('release-notes'));
    expect(skillRead(cwd, 'read', { path: file })).toEqual({ name: 'release-notes', path: file });
    expect(skillRead(cwd, 'read', { path: '.github/skills/release-notes/SKILL.md' })).toEqual({ name: 'release-notes', path: file });
  });

  it('keeps the folder name for a SKILL.md outside the skill folders', () => {
    expect(skillRead(cwd, 'cat', { path: 'vendor/ad-hoc/SKILL.md' })?.name).toBe('ad-hoc');
  });

  it('ignores every other file read', () => {
    expect(skillRead(cwd, 'read', { path: 'README.md' })).toBeNull();
    expect(skillRead(cwd, 'read', { path: '.github/skills/release-notes/references/notes.md' })).toBeNull();
    expect(skillRead(cwd, 'bash', { path: '.github/skills/release-notes/SKILL.md' })).toBeNull();
    expect(skillRead(cwd, 'read', {})).toBeNull();
    expect(skillRead(cwd, 'read', null)).toBeNull();
  });
});

/**
 * ADR-0099: the Copilot CLI's file-backed skills (plugins) become readable, persistent and restorable, taken only from
 * what `copilot skill list` reported.
 */
describe('Copilot CLI skills', () => {
  const row = (name: string, detail: string | null, extra: Partial<{ source: string; enabled: boolean }> = {}) =>
    ({ name, detail, group: 'Plugin · pv', source: 'plugin', enabled: true, ...extra });

  afterEach(() => rememberCliSkills([]));

  it('lists nothing before the CLI has been read, and a plugin skill after it', () => {
    const dir = path.join(root, 'copilot', 'plugins', 'pv', 'skills', 'backlog');
    write(path.join(dir, 'SKILL.md'), skill('backlog'));
    expect(allSkills(cwd).some((entry) => entry.name === 'backlog')).toBe(false);
    rememberCliSkills([row('backlog', dir)]);
    const found = allSkills(cwd).find((entry) => entry.name === 'backlog');
    expect(found).toMatchObject({ origin: 'copilot', editable: false });
    expect(listSkills(cwd).some((entry) => entry.name === 'backlog')).toBe(false);
  });

  it('keeps built-ins, missing files and a file whose own name differs out', () => {
    const own = path.join(root, 'copilot', 'plugins', 'pv', 'skills', 'other');
    write(path.join(own, 'SKILL.md'), skill('renamed'));
    const shipped = path.join(root, 'pkg', 'skills', 'shipped');
    write(path.join(shipped, 'SKILL.md'), skill('shipped'));
    rememberCliSkills([row('other', own), row('gone', path.join(root, 'nope')), row('shipped', shipped, { source: 'builtin' })]);
    expect(allSkills(cwd).filter((entry) => ['other', 'gone', 'shipped'].includes(entry.name))).toEqual([]);
  });

  it('follows the CLI switch, the workspace switch and the persistent marks', () => {
    const dir = path.join(root, 'copilot', 'plugins', 'pv', 'skills', 'backlog');
    write(path.join(dir, 'SKILL.md'), skill('backlog'));
    rememberCliSkills([row('backlog', dir)]);
    const get = (scope?: string) => allSkills(cwd, scope).find((entry) => entry.name === 'backlog')!;
    expect(get().persistent).toBeUndefined();
    setSkillsPersistent({ ids: ['backlog'], origin: 'copilot', persistent: true, cwd });
    expect(get().persistent).toBe(true);
    expect(persistentSkillNames(cwd, null, { uses: [{ name: 'backlog' }] })).toEqual(['backlog']);
    expect(persistentSkillNames(cwd, null, { uses: [{ name: 'backlog' }], unpinned: ['backlog'] })).toEqual([]);
    expect(persistentSkillPrompt(cwd, ['backlog'])).toContain('Do the thing.');
    expect(withPersistentState([{ name: 'backlog', source: 'plugin', group: 'Plugin · pv', detail: dir, enabled: true }], cwd, 'ws-a')[0])
      .toMatchObject({ persistable: true, persistent: true, persistentInherited: true, persistentOverride: false });
    setScopeSkillPersistent('ws-a', 'copilot', 'backlog', 'off');
    expect(get('ws-a').persistent).toBeUndefined();
    expect(get('ws-b').persistent).toBe(true);
    setScopeCapability('ws-a', 'skill', 'copilot', 'backlog', 'off');
    expect(get('ws-a').disabled).toBe(true);
    expect(persistentSkillNames(cwd, 'ws-a', { pinned: ['backlog'] })).toEqual([]);
    rememberCliSkills([row('backlog', dir, { enabled: false })]);
    expect(get('ws-b').disabled).toBe(true);
  });

  it('recognises the CLI skill tool and a SKILL.md view of a plugin skill', () => {
    const dir = path.join(root, 'copilot', 'plugins', 'pv', 'skills', 'backlog');
    write(path.join(dir, 'SKILL.md'), skill('backlog'));
    rememberCliSkills([row('backlog', dir)]);
    expect(skillRead(cwd, 'skill', { skill: 'backlog' })).toEqual({ name: 'backlog', path: path.join(dir, 'SKILL.md') });
    expect(skillRead(cwd, 'view', { path: path.join(dir, 'SKILL.md') })?.name).toBe('backlog');
    expect(skillRead(cwd, 'skill', { skill: 'unknown' })).toBeNull();
  });

  it('refuses to mark a skill the CLI did not list', () => {
    expect(setSkillsPersistent({ ids: ['ghost'], origin: 'copilot', persistent: true, cwd })).toEqual({ changed: [], skipped: ['ghost'] });
  });
});

/**
 * The skill inventory is cached per folder and scope, not in a single entry: every worktree session has its own folder
 * and `/api/skills` asks twice per open (`?cwd=` and `?cwd=&scopeId=`), so one entry was rewritten by the next folder
 * and every call paid a full scan (~80 ms).
 */
describe('skill inventory cache', () => {
  it('keeps one list per folder, so two worktrees do not evict each other', () => {
    const other = path.join(root, 'other');
    write(path.join(cwd, '.claude', 'skills', 'alpha', 'SKILL.md'), skill('alpha'));
    write(path.join(other, '.claude', 'skills', 'beta', 'SKILL.md'), skill('beta'));
    const first = listSkills(cwd);
    const second = listSkills(other);
    expect(first.some((entry) => entry.name === 'alpha')).toBe(true);
    expect(second.some((entry) => entry.name === 'beta')).toBe(true);
    // Asking again in the first folder is still that folder's list, not the second one's.
    const again = listSkills(cwd);
    expect(again).toBe(first);
    expect(again.some((entry) => entry.name === 'beta')).toBe(false);
    // The same folder in a scope is its own entry, and both survive each other.
    const scoped = listSkills(cwd, 'scope_one');
    expect(listSkills(cwd)).toBe(first);
    expect(scoped.some((entry) => entry.name === 'alpha')).toBe(true);
    // A new skill on disk is seen once the cache is invalidated (the writes do that).
    write(path.join(cwd, '.claude', 'skills', 'gamma', 'SKILL.md'), skill('gamma'));
    expect(listSkills(cwd).some((entry) => entry.name === 'gamma')).toBe(false);
    invalidateSkills();
    expect(listSkills(cwd).some((entry) => entry.name === 'gamma')).toBe(true);
  });
});
