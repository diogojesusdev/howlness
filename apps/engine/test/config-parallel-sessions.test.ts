import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SettingsStore } from '../src/config.js';
import { paths } from '../src/paths.js';

let root = '';
let previous: string | undefined;
beforeAll(() => {
  previous = process.env.HOWLNESS_DATA_DIR;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-parallel-'));
  process.env.HOWLNESS_DATA_DIR = root;
});
afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(root, { recursive: true, force: true });
});

/** The setting behind the parallel cap: 4 unless the user says otherwise, and always 1-16. */
describe('the parallel session cap in settings', () => {
  const edit = (maxParallelSessions: unknown) => {
    const file = paths.settings();
    const stored = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(file, JSON.stringify({ ...stored, maxParallelSessions }));
  };

  it('is 4 when nobody set it', () => {
    expect(new SettingsStore().get().maxParallelSessions).toBe(4);
  });

  it('keeps what the user saved, across a restart', () => {
    const store = new SettingsStore();
    expect(store.save({ maxParallelSessions: 6 }).maxParallelSessions).toBe(6);
    expect(new SettingsStore().get().maxParallelSessions).toBe(6);
  });

  it('clamps what a patch sends into 1-16', () => {
    const store = new SettingsStore();
    expect(store.save({ maxParallelSessions: 99 }).maxParallelSessions).toBe(16);
    expect(store.save({ maxParallelSessions: 0 }).maxParallelSessions).toBe(1);
    expect(store.save({ maxParallelSessions: Number.NaN }).maxParallelSessions).toBe(4);
  });

  it('clamps a hand-edited settings file when it loads', () => {
    edit(-2);
    expect(new SettingsStore().get().maxParallelSessions).toBe(1);
    edit(40);
    expect(new SettingsStore().get().maxParallelSessions).toBe(16);
    edit('many');
    expect(new SettingsStore().get().maxParallelSessions).toBe(4);
    edit(null);
    expect(new SettingsStore().get().maxParallelSessions).toBe(4);
  });
});
