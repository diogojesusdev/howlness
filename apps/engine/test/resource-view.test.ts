import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { invalidateAgents } from '../src/agents.js';
import { invalidateSkills } from '../src/skills.js';
import { saveMcpServer } from '../src/mcp.js';
import { parseViewableKind, viewResource } from '../src/resource-view.js';

let root = '';
let cwd = '';

beforeEach(() => {
  root = tempDir('resview-');
  cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  invalidateAgents();
  invalidateSkills();
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(root, { recursive: true, force: true });
  invalidateAgents();
  invalidateSkills();
});

describe('resource view', () => {
  it('reads a project skill and names its folder', () => {
    const dir = path.join(cwd, '.github', 'skills', 'demo');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: demo\ndescription: A demo.\n---\n\n# Demo\n');
    invalidateSkills();
    const view = viewResource('skill', 'demo', cwd);
    expect(view.markdown).toContain('# Demo');
    expect(view.dir).toBe(dir);
  });

  it('shows an MCP server as JSON with environment values hidden', () => {
    saveMcpServer({ name: 'secretive', target: 'user', config: { type: 'stdio', command: 'node', args: ['x.js'], env: { TOKEN: 'abc123' } } });
    const view = viewResource('mcp', 'secretive', cwd);
    expect(view.markdown).toContain('"command": "node"');
    expect(view.markdown).not.toContain('abc123');
    expect(view.dir).toBeTruthy();
  });

  it('refuses an unknown kind', () => {
    expect(() => parseViewableKind('file')).toThrow();
  });
});
