import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findImageFile } from '../src/image-files.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-image-'));
fs.writeFileSync(path.join(dir, 'shot.png'), 'png');
fs.writeFileSync(path.join(dir, 'notes.txt'), 'text');
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('findImageFile', () => {
  it('finds a picture by relative or absolute path', () => {
    expect(findImageFile('shot.png', [null, dir])?.mime).toBe('image/png');
    expect(findImageFile(path.join(dir, 'shot.png').replace(/\\/g, '/'), [])).not.toBeNull();
  });

  it('serves pictures only, never from a network path', () => {
    expect(findImageFile('notes.txt', [dir])).toBeNull();
    expect(findImageFile('missing.png', [dir])).toBeNull();
    expect(findImageFile('\\\\host\\share\\x.png', [dir])).toBeNull();
    expect(findImageFile('//host/share/x.png', [dir])).toBeNull();
    expect(findImageFile('file://host/share/x.png', [])).toBeNull();
  });
});
