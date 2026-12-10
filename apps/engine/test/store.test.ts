import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readJson, renameWithRetry, writeFileAtomic, writeJson } from '../src/store.js';

const failure = (code: string) => Object.assign(new Error(`${code}: simulated`), { code });

describe('renameWithRetry', () => {
  it('retries a rename Windows refuses while the target is held open, then succeeds', () => {
    const calls: string[] = [];
    let refusals = 2;
    renameWithRetry('a.tmp', 'a.json', (from, to) => {
      calls.push(`${from}->${to}`);
      if (refusals-- > 0) throw failure('EPERM');
    });
    expect(calls).toHaveLength(3);
  });

  it('retries EACCES and EBUSY the same way', () => {
    const codes = ['EACCES', 'EBUSY'];
    let calls = 0;
    renameWithRetry('a.tmp', 'a.json', () => {
      calls += 1;
      const code = codes.shift();
      if (code) throw failure(code);
    });
    expect(calls).toBe(3);
  });

  it('does not retry an error that will not go away', () => {
    let calls = 0;
    expect(() => renameWithRetry('a.tmp', 'a.json', () => {
      calls += 1;
      throw failure('ENOENT');
    })).toThrow(/ENOENT/);
    expect(calls).toBe(1);
  });

  it('gives up after the last attempt and throws the transient error', () => {
    let calls = 0;
    expect(() => renameWithRetry('a.tmp', 'a.json', () => {
      calls += 1;
      throw failure('EPERM');
    }, 3)).toThrow(/EPERM/);
    expect(calls).toBe(3);
  });
});

describe('writeFileAtomic', () => {
  let dir = '';
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it('creates parent folders, writes the text and leaves no temp file behind', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-store-'));
    const file = path.join(dir, 'nested', 'deeper', 'data.json');
    writeJson(file, { a: 1 });
    writeFileAtomic(file, '{"a":2}\n');
    expect(readJson(file, null)).toEqual({ a: 2 });
    expect(fs.readdirSync(path.dirname(file))).toEqual(['data.json']);
  });

  it('two writes in the same millisecond do not share a temp file', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-store-'));
    const file = path.join(dir, 'data.json');
    for (let index = 0; index < 50; index += 1) writeJson(file, { index });
    expect(readJson(file, null)).toEqual({ index: 49 });
    expect(fs.readdirSync(dir)).toEqual(['data.json']);
  });
});
