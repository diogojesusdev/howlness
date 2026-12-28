import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { howlnessHome } from '../src/home.js';
import { dataDir, realDataDirs } from '../src/paths.js';

const KEYS = ['HOWLNESS_HOME', 'HOWLNESS_DATA_DIR', 'VITEST'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of KEYS) saved[key] = process.env[key];
  delete process.env.HOWLNESS_HOME;
  delete process.env.HOWLNESS_DATA_DIR;
});

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const temp = path.join(os.tmpdir(), 'howlness-guard-test');
const realHome = path.join(os.homedir(), '.howlness');

describe('real folders under a test runner', () => {
  it('refuses to fall back to the real data folder and home when nothing is set', () => {
    expect(() => dataDir()).toThrow(/real folder/);
    expect(() => howlnessHome()).toThrow(/real folder/);
  });

  it('refuses a data folder or home that names the real one', () => {
    for (const real of realDataDirs()) {
      process.env.HOWLNESS_DATA_DIR = real;
      expect(() => dataDir()).toThrow(/names it|real folder/);
      expect(() => howlnessHome()).toThrow(/real folder/);
    }
    process.env.HOWLNESS_DATA_DIR = temp;
    process.env.HOWLNESS_HOME = realHome;
    expect(() => howlnessHome()).toThrow(/HOWLNESS_HOME names it|real folder/);
  });

  it('accepts temporary folders, and folders below a real one (a worktree of the app lives there)', () => {
    process.env.HOWLNESS_DATA_DIR = temp;
    expect(dataDir()).toBe(path.resolve(temp));
    expect(howlnessHome()).toBe(path.join(path.resolve(temp), 'home'));
    process.env.HOWLNESS_HOME = path.join(temp, 'elsewhere');
    expect(howlnessHome()).toBe(path.resolve(temp, 'elsewhere'));
    process.env.HOWLNESS_DATA_DIR = path.join(realDataDirs()[1], 'repos', 'worktrees', 'x', '.test-tmp', 'data');
    expect(dataDir()).toBe(path.resolve(process.env.HOWLNESS_DATA_DIR));
  });

  it('leaves the installed app alone: without a test runner the defaults still apply', () => {
    delete process.env.VITEST;
    expect(dataDir()).toBe(realDataDirs()[0]);
    expect(howlnessHome()).toBe(realHome);
  });
});
