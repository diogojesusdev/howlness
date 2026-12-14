import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_WINDOW, readCodeWindow, windowOf } from '../../src/features/openspec/code-window.js';
import { tempDir } from '../helpers/tmp.js';

let folder = '';

beforeEach(() => {
  folder = tempDir('code-window-');
});

afterEach(() => {
  fs.rmSync(folder, { recursive: true, force: true });
});

describe('windowOf', () => {
  const text = Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join('\n') + '\n';

  it('returns the lines asked for, numbered from `start`', () => {
    expect(windowOf(text, 3, 5)).toEqual({ start: 3, lines: ['line 3', 'line 4', 'line 5'], total: 10 });
  });

  it('clamps to the file, and treats the final newline as no extra line', () => {
    expect(windowOf(text, -4, 99)).toMatchObject({ start: 1, total: 10 });
    expect(windowOf(text, 9, 99).lines).toEqual(['line 9', 'line 10']);
  });

  it('never returns more than MAX_WINDOW lines', () => {
    const long = Array.from({ length: MAX_WINDOW + 50 }, () => 'x').join('\r\n');
    expect(windowOf(long, 1, 100_000).lines).toHaveLength(MAX_WINDOW);
  });
});

describe('readCodeWindow', () => {
  it('reads a file of the checkout', async () => {
    fs.mkdirSync(path.join(folder, 'src'));
    fs.writeFileSync(path.join(folder, 'src', 'a.ts'), 'one\ntwo\nthree\n');
    expect(await readCodeWindow(folder, 'src/a.ts', 2, 3)).toEqual({ path: 'src/a.ts', start: 2, lines: ['two', 'three'], total: 3 });
  });

  it('refuses a path outside the checkout, a missing file and a binary file', async () => {
    fs.writeFileSync(path.join(folder, 'bin.dat'), Buffer.from([65, 0, 66]));
    await expect(readCodeWindow(folder, '../secret.txt', 1, 2)).rejects.toThrow();
    await expect(readCodeWindow(folder, 'nope.ts', 1, 2)).rejects.toMatchObject({ status: 404 });
    await expect(readCodeWindow(folder, 'bin.dat', 1, 2)).rejects.toMatchObject({ status: 415 });
  });
});
