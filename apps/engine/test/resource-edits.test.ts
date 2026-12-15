import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import {
  fileEditState,
  overrideReverted,
  overrideSaved,
  overrideState,
  restoreTrackedFile,
  revertTrackedFile,
  takeDiscarded,
  writeTrackedFile,
} from '../src/resource-edits.js';

let root = '';

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

const read = (file: string) => fs.readFileSync(file, 'utf8');

beforeEach(() => {
  root = tempDir('edits-');
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('files edited in place', () => {
  it('reverts to the original and restores the edit until the next save', () => {
    const file = path.join(root, 'copilot', 'skills', 'mine', 'SKILL.md');
    write(file, 'original');
    writeTrackedFile(file, 'mine');
    expect(read(file)).toBe('mine');
    expect(fileEditState(file)).toEqual({ edited: true, canRestore: false });

    expect(revertTrackedFile(file)).toBe(true);
    expect(read(file)).toBe('original');
    expect(fileEditState(file)).toEqual({ edited: false, canRestore: true });

    expect(restoreTrackedFile(file)).toBe(true);
    expect(read(file)).toBe('mine');
    expect(fileEditState(file)).toEqual({ edited: true, canRestore: false });

    revertTrackedFile(file);
    writeTrackedFile(file, 'second');
    expect(fileEditState(file)).toEqual({ edited: true, canRestore: false });
    expect(restoreTrackedFile(file)).toBe(false);
  });

  it('keeps the first original across several saves', () => {
    const file = path.join(root, 'copilot', 'agents', 'a.agent.md');
    write(file, 'original');
    writeTrackedFile(file, 'one');
    writeTrackedFile(file, 'two');
    revertTrackedFile(file);
    expect(read(file)).toBe('original');
  });

  it('puts the edit back on top of a plugin update and flags it', () => {
    const file = path.join(root, 'copilot', 'installed-plugins', 'm', 'p', 'skills', 's', 'SKILL.md');
    write(file, 'v1');
    writeTrackedFile(file, 'mine');
    write(file, 'v2');
    expect(fileEditState(file)).toEqual({ edited: true, canRestore: false, upstreamUpdated: true });
    expect(read(file)).toBe('mine');

    revertTrackedFile(file);
    expect(read(file)).toBe('v2');
    expect(fileEditState(file)).toEqual({ edited: false, canRestore: true });
  });

  it('accepts an outside change to a personal file instead of overwriting it', () => {
    const file = path.join(root, 'copilot', 'skills', 'mine', 'SKILL.md');
    write(file, 'original');
    writeTrackedFile(file, 'mine');
    write(file, 'changed in another editor');
    expect(fileEditState(file)).toEqual({ edited: true, canRestore: false });
    expect(read(file)).toBe('changed in another editor');
    write(file, 'original');
    expect(fileEditState(file)).toBeUndefined();
  });

  it('has no state for a file it never wrote', () => {
    const file = path.join(root, 'copilot', 'skills', 'x', 'SKILL.md');
    write(file, 'a');
    expect(fileEditState(file)).toBeUndefined();
    expect(revertTrackedFile(file)).toBe(false);
  });
});

describe('override edits', () => {
  it('keeps a reverted override until the next save', () => {
    const key = 'builtin-skill:terse';
    expect(overrideState(key, true)).toEqual({ edited: true, canRestore: false });
    overrideReverted(key, 'my copy');
    expect(overrideState(key, false)).toEqual({ edited: false, canRestore: true });
    overrideSaved(key);
    expect(overrideState(key, true)).toEqual({ edited: true, canRestore: false });

    overrideReverted(key, 'my copy');
    expect(takeDiscarded(key)).toBe('my copy');
    expect(overrideState(key, false)).toBeUndefined();
  });
});
