import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { invalidateAgents, listAgents } from '../src/agents.js';
import { bulkInstallAgents, bulkInstallSkills } from '../src/bulk-import.js';
import { importMcpDetailed, listMcpServers } from '../src/mcp.js';
import { invalidateSkills, listSkills } from '../src/skills.js';

let root = '';
let cwd = '';

const skill = (name: string, description = `does ${name}`) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
const agent = (name: string) => `---\nname: ${name}\ndescription: is ${name}\n---\n\nYou are ${name}.\n`;

beforeEach(() => {
  root = tempDir('bulk-');
  cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  invalidateSkills();
  invalidateAgents();
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(root, { recursive: true, force: true });
  invalidateSkills();
  invalidateAgents();
});

describe('bulk skills', () => {
  it('installs loose SKILL.md files and whole folders in one go', () => {
    const result = bulkInstallSkills({
      cwd,
      items: [
        { relPath: 'alpha/SKILL.md', content: skill('alpha') },
        { relPath: 'alpha/references/notes.md', content: '# notes' },
        { relPath: 'pack/beta/SKILL.md', content: skill('beta') },
        { relPath: 'pack/beta/scripts/run.mjs', content: 'export {};' },
      ],
    });
    expect(result.outcomes.map((entry) => [entry.name, entry.status, entry.files])).toEqual([
      ['alpha', 'added', 2],
      ['beta', 'added', 2],
    ]);
    const root1 = path.join(root, 'data', 'home', 'customize', 'skills');
    expect(fs.existsSync(path.join(root1, 'alpha', 'references', 'notes.md'))).toBe(true);
    expect(fs.existsSync(path.join(root1, 'beta', 'scripts', 'run.mjs'))).toBe(true);
    expect(listSkills(cwd).filter((entry) => ['alpha', 'beta'].includes(entry.name))).toHaveLength(2);
  });

  it('takes the name from a loose file\'s frontmatter and reports each bad file without stopping', () => {
    const result = bulkInstallSkills({
      cwd,
      items: [
        { relPath: 'SKILL.md', content: skill('loose-one') },
        { relPath: 'bad/SKILL.md', content: '---\nname: bad\n---\nno description' },
        { relPath: 'Bad Name/SKILL.md', content: '# nothing' },
        { relPath: 'good/SKILL.md', content: skill('good') },
        { relPath: 'stray/readme.md', content: 'no skill here' },
      ],
    });
    const byName = Object.fromEntries(result.outcomes.map((entry) => [entry.name, entry.status]));
    expect(byName['loose-one']).toBe('added');
    expect(byName.good).toBe('added');
    expect(byName.bad).toBe('invalid');
    expect(byName['Bad Name']).toBe('invalid');
    expect(byName['stray/readme.md']).toBe('invalid');
  });

  it('reports a collision unless told to replace, and a dry run writes nothing', () => {
    const items = [{ relPath: 'alpha/SKILL.md', content: skill('alpha') }];
    expect(bulkInstallSkills({ cwd, items, dryRun: true }).outcomes[0]!.status).toBe('added');
    expect(listSkills(cwd).some((entry) => entry.name === 'alpha')).toBe(false);
    bulkInstallSkills({ cwd, items });
    expect(bulkInstallSkills({ cwd, items }).outcomes[0]!.status).toBe('conflict');
    expect(bulkInstallSkills({ cwd, items, overwrite: true }).outcomes[0]!.status).toBe('replaced');
  });

  it('flags two files in one upload that define the same skill', () => {
    const result = bulkInstallSkills({
      cwd,
      items: [
        { relPath: 'a/SKILL.md', content: skill('same') },
        { relPath: 'b/SKILL.md', content: skill('same') },
      ],
    });
    expect(result.outcomes.map((entry) => entry.status).sort()).toEqual(['added', 'conflict']);
  });

  it('refuses paths that climb out of the upload and oversized batches', () => {
    const result = bulkInstallSkills({
      cwd,
      items: [
        { relPath: '../evil/SKILL.md', content: skill('evil') },
        { relPath: 'ok/SKILL.md', content: skill('ok') },
      ],
    });
    expect(result.outcomes.find((entry) => entry.name === '../evil/SKILL.md')?.status).toBe('invalid');
    expect(fs.existsSync(path.join(root, 'evil'))).toBe(false);
    expect(() => bulkInstallSkills({ cwd, items: [] })).toThrow();
    const many = Array.from({ length: 201 }, (_, index) => ({ relPath: `s${index}/SKILL.md`, content: skill(`s${index}`) }));
    expect(() => bulkInstallSkills({ cwd, items: many })).toThrow(/Too many/);
  });

  it('installs into the project folder when asked', () => {
    const result = bulkInstallSkills({ cwd, target: 'project', items: [{ relPath: 'p/SKILL.md', content: skill('p') }] });
    expect(result.outcomes[0]!.status).toBe('added');
    expect(fs.existsSync(path.join(cwd, '.github', 'skills', 'p', 'SKILL.md'))).toBe(true);
  });
});

describe('bulk agents', () => {
  it('installs several agent files and skips what is not an agent', () => {
    const result = bulkInstallAgents({
      cwd,
      items: [
        { relPath: 'one.agent.md', content: agent('Reviewer One') },
        { relPath: 'two.md', content: agent('Reviewer Two') },
        { relPath: 'notes.txt', content: 'hello' },
        { relPath: 'broken.agent.md', content: '---\nname: no description\n---\nhi' },
      ],
    });
    const byName = Object.fromEntries(result.outcomes.map((entry) => [entry.name, entry.status]));
    expect(byName['reviewer-one']).toBe('added');
    expect(byName['reviewer-two']).toBe('added');
    expect(byName['notes.txt']).toBe('invalid');
    expect(byName['broken.agent.md']).toBe('invalid');
    expect(listAgents(cwd).filter((entry) => entry.id.startsWith('reviewer-'))).toHaveLength(2);
  });

  it('reports collisions and honours overwrite and dry run', () => {
    const items = [{ relPath: 'one.agent.md', content: agent('Solo') }];
    bulkInstallAgents({ cwd, items });
    expect(bulkInstallAgents({ cwd, items }).outcomes[0]!.status).toBe('conflict');
    expect(bulkInstallAgents({ cwd, items, overwrite: true, dryRun: true }).outcomes[0]!.status).toBe('replaced');
    expect(bulkInstallAgents({ cwd, items, overwrite: true }).outcomes[0]!.status).toBe('replaced');
  });
});

describe('bulk MCP import', () => {
  it('adds several servers from several documents and reports the bad one', () => {
    const outcomes = importMcpDetailed({
      cwd,
      jsons: [
        JSON.stringify({ mcpServers: { one: { command: 'node', args: ['a.js'] }, two: { url: 'https://example.com/mcp' } } }),
        JSON.stringify({ three: { command: 'npx' }, broken: { nothing: true } }),
        JSON.stringify({ name: 'solo', command: 'solo-cmd' }),
        '{ not json',
      ],
    });
    const byName = Object.fromEntries(outcomes.map((entry) => [entry.name, entry.status]));
    expect(byName).toMatchObject({ one: 'added', two: 'added', three: 'added', solo: 'added', broken: 'invalid' });
    expect(outcomes.some((entry) => entry.status === 'invalid' && entry.name.startsWith('document'))).toBe(true);
    expect(listMcpServers(cwd).map((entry) => entry.name).sort()).toEqual(['one', 'solo', 'three', 'two']);
  });

  it('reports a name already configured, supports dry run and onlyNames', () => {
    const json = JSON.stringify({ mcpServers: { a: { command: 'x' }, b: { command: 'y' } } });
    expect(importMcpDetailed({ cwd, jsons: [json], dryRun: true }).map((entry) => entry.status)).toEqual(['added', 'added']);
    expect(listMcpServers(cwd)).toHaveLength(0);
    importMcpDetailed({ cwd, jsons: [json], onlyNames: ['a'] });
    expect(listMcpServers(cwd).map((entry) => entry.name)).toEqual(['a']);
    const again = importMcpDetailed({ cwd, jsons: [json] });
    expect(Object.fromEntries(again.map((entry) => [entry.name, entry.status]))).toEqual({ a: 'conflict', b: 'added' });
    expect(importMcpDetailed({ cwd, jsons: [json], overwrite: true }).map((entry) => entry.status)).toEqual(['replaced', 'replaced']);
  });

  it('saves into the project file with its trust when targeted at the folder', () => {
    importMcpDetailed({ cwd, jsons: [JSON.stringify({ proj: { command: 'x' } })], target: 'project' });
    const entry = listMcpServers(cwd).find((server) => server.name === 'proj');
    expect(entry?.origin).toBe('project');
    expect(entry?.trusted).toBe(true);
  });
});
