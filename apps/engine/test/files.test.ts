import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listFiles, listTree, readTextFile, referencedFile, safeJoin, searchFiles, writeTextFile } from '../src/files.js';
import { tempDir } from './helpers/tmp.js';

let dir = '';

beforeEach(() => {
  dir = tempDir('files-');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export const a = 1;\n');
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'node_modules', 'ignored.js'), 'nope');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('safeJoin', () => {
  it('resolves paths inside the root', () => {
    expect(safeJoin(dir, 'src/index.ts')).toBe(path.join(dir, 'src', 'index.ts'));
  });

  it('refuses escapes', () => {
    expect(() => safeJoin(dir, '../secret.txt')).toThrow(/outside/);
    expect(() => safeJoin(dir, 'src/../../secret.txt')).toThrow(/outside/);
  });

  it('refuses a symlink that leads out of the root, even for a file not created yet', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-outside-'));
    try {
      fs.symlinkSync(outside, path.join(dir, 'escape'), 'junction');
      expect(() => safeJoin(dir, 'escape')).toThrow(/outside/);
      expect(() => safeJoin(dir, 'escape/new.txt')).toThrow(/outside/);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('files', () => {
  it('resolves explicit references in another added folder while leaving ordinary file access confined', () => {
    const current = path.join(dir, 'session');
    fs.mkdirSync(current);
    const scopes = [{ id: 'shared', path: path.join(dir, 'src') }];
    expect(referencedFile(current, '../src/index.ts', scopes)).toMatchObject({ scopeId: 'shared', path: 'index.ts', content: 'export const a = 1;\n', unavailable: false });
    expect(referencedFile(current, path.join(dir, 'src', 'index.ts'), scopes)).toMatchObject({ scopeId: 'shared', path: 'index.ts' });
    expect(() => readTextFile(current, '../src/index.ts')).toThrow(/outside/);
    expect(() => referencedFile(current, '../src/missing.ts', scopes)).toThrow(/ENOENT/);
  });
  it('does not read outside added folders, including symlink escapes', () => {
    expect(referencedFile(dir, 'src/index.ts', [])).toMatchObject({ unavailable: false, scopeId: null, content: 'export const a = 1;\n' });
    fs.mkdirSync(path.join(dir, '.ssh'));
    fs.writeFileSync(path.join(dir, '.ssh', 'config'), 'Host x');
    fs.writeFileSync(path.join(dir, '.env.local'), 'KEY=1');
    fs.writeFileSync(path.join(dir, 'api_token.txt'), 'abc');
    for (const name of ['.ssh/config', '.env.local', 'api_token.txt', 'missing.txt']) expect(referencedFile(dir, name, [])).toMatchObject({ unavailable: true });
    fs.writeFileSync(path.join(dir, 'big.txt'), 'x'.repeat(200_000));
    expect(referencedFile(dir, 'big.txt', [])).toMatchObject({ unavailable: false, truncated: true });
    // A link is judged by where it ends up: one into a key folder stays unavailable.
    fs.symlinkSync(path.join(dir, '.ssh'), path.join(dir, 'node_modules', 'escape'), 'junction');
    expect(referencedFile(dir, 'node_modules/escape/config', [{ id: 'modules', path: path.join(dir, 'node_modules') }])).toMatchObject({ unavailable: true });
  });
  it('lists files without node_modules', () => {
    const entries = listTree(dir, '', 3);
    const paths = entries.map((entry) => entry.path);
    expect(paths).toContain('src');
    expect(paths).toContain('src/index.ts');
    expect(paths.some((entry) => entry.startsWith('node_modules'))).toBe(false);
  });

  it('lists every file path for the UI file-name index, skipping node_modules and dot folders', () => {
    fs.mkdirSync(path.join(dir, '.worktrees', 'older'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.worktrees', 'older', 'PromptEditor.svelte'), '');
    fs.writeFileSync(path.join(dir, 'src', 'PromptEditor.svelte'), '');
    const { files, truncated } = listFiles(dir);
    expect(files).toContain('src/index.ts');
    expect(files).toContain('src/PromptEditor.svelte');
    expect(files.some((file) => file.includes('node_modules') || file.includes('.worktrees'))).toBe(false);
    expect(truncated).toBe(false);
  });

  it('says when the file-name walk was cut short rather than past a cap', () => {
    fs.writeFileSync(path.join(dir, 'src', 'a.ts'), '');
    const { files, truncated } = listFiles(dir, 1);
    expect(files).toHaveLength(1);
    expect(truncated).toBe(true);
    expect(listFiles(dir, 100).truncated).toBe(false);
  });

  it('reads and writes text', () => {
    const read = readTextFile(dir, 'src/index.ts');
    expect(read.binary).toBe(false);
    expect(read.content).toContain('export const a = 1');
    writeTextFile(dir, 'src/new.ts', 'hello\n');
    expect(fs.readFileSync(path.join(dir, 'src', 'new.ts'), 'utf8')).toBe('hello\n');
  });

  it('finds paths by query from a cached walk, and a write through the app is seen at once', () => {
    writeTextFile(dir, 'src/feature.ts', 'export const f = 1;\n');
    expect(searchFiles(dir, 'feature').map((entry) => entry.path)).toEqual(['src/feature.ts']);
    // The walk is cached for a few seconds: a file dropped on disk behind the app's back waits for the cache.
    fs.writeFileSync(path.join(dir, 'src', 'feature-late.ts'), 'late\n');
    expect(searchFiles(dir, 'feature').map((entry) => entry.path)).toEqual(['src/feature.ts']);
    // A write through the engine drops the cache, so the next search sees the new file.
    writeTextFile(dir, 'src/feature-app.ts', 'app\n');
    expect(searchFiles(dir, 'feature').map((entry) => entry.path).sort()).toEqual(['src/feature-app.ts', 'src/feature-late.ts', 'src/feature.ts']);
    expect(searchFiles(dir, '').length).toBe(0);
  });

  it('detects binary content', () => {
    fs.writeFileSync(path.join(dir, 'image.bin'), Buffer.from([0, 1, 2, 3]));
    expect(readTextFile(dir, 'image.bin').binary).toBe(true);
  });

  it('refuses a guarded write when the file changed since it was read, unless forced', () => {
    const { etag } = readTextFile(dir, 'src/index.ts');
    expect(writeTextFile(dir, 'src/index.ts', 'export const a = 2;\n', { etag }).etag).toBe(readTextFile(dir, 'src/index.ts').etag);
    expect(() => writeTextFile(dir, 'src/index.ts', 'stale\n', { etag })).toThrow(/changed on disk/);
    expect(fs.readFileSync(path.join(dir, 'src', 'index.ts'), 'utf8')).toBe('export const a = 2;\n');
    writeTextFile(dir, 'src/index.ts', 'forced\n', { etag, force: true });
    expect(fs.readFileSync(path.join(dir, 'src', 'index.ts'), 'utf8')).toBe('forced\n');
    expect(() => writeTextFile(dir, '../escape.txt', 'x', { etag: '' })).toThrow(/outside/);
  });
});
