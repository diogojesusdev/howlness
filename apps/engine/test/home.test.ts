import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { customizeDir, howlnessHome, migrateToHome, userResourcePath } from '../src/home.js';
import { userMcpFile } from '../src/mcp.js';

let root = '';
const saved = { home: process.env.HOWLNESS_HOME, data: process.env.HOWLNESS_DATA_DIR };

beforeEach(() => {
  root = tempDir('home-');
  delete process.env.HOWLNESS_HOME;
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
});

afterEach(() => {
  if (saved.home === undefined) delete process.env.HOWLNESS_HOME;
  else process.env.HOWLNESS_HOME = saved.home;
  if (saved.data === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = saved.data;
});

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

describe('howlness home', () => {
  it('keeps a dev or test engine inside its own data folder, and follows HOWLNESS_HOME', () => {
    expect(howlnessHome()).toBe(path.join(root, 'data', 'home'));
    process.env.HOWLNESS_HOME = path.join(root, 'elsewhere');
    expect(customizeDir()).toBe(path.join(root, 'elsewhere', 'customize'));
  });

  it('reads the data folder until the copy has run, then the home copy', () => {
    write(path.join(root, 'data', 'mcp.json'), '{"mcpServers":{}}');
    expect(userMcpFile()).toBe(path.join(root, 'data', 'mcp.json'));
    const result = migrateToHome();
    expect(result).toEqual({ copied: ['mcp.json'] });
    expect(userMcpFile()).toBe(path.join(customizeDir(), 'mcp.json'));
    // The original stays as it was.
    expect(fs.existsSync(path.join(root, 'data', 'mcp.json'))).toBe(true);
  });

  it('copies folders once and never overwrites what is already in the home', () => {
    write(path.join(root, 'data', 'skills', 'mine', 'SKILL.md'), 'old');
    write(path.join(root, 'data', 'agents', 'a.agent.md'), 'agent');
    write(path.join(customizeDir(), 'agents', 'b.agent.md'), 'already there');
    expect(migrateToHome().copied).toEqual(['skills']);
    expect(fs.readFileSync(path.join(customizeDir(), 'skills', 'mine', 'SKILL.md'), 'utf8')).toBe('old');
    expect(fs.existsSync(path.join(customizeDir(), 'agents', 'a.agent.md'))).toBe(false);
    write(path.join(root, 'data', 'skills', 'later', 'SKILL.md'), 'later');
    expect(migrateToHome().copied).toEqual([]);
    expect(fs.existsSync(path.join(customizeDir(), 'skills', 'later'))).toBe(false);
  });

  it('writes new resources to the home when nothing old exists', () => {
    expect(userResourcePath('agents')).toBe(path.join(customizeDir(), 'agents'));
  });
});
