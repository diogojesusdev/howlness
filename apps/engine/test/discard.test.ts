import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discardChanges, uncommittedFiles } from '../src/git.js';
import { tempDir } from './helpers/tmp.js';

/**
 * Discarding uncommitted changes: a tracked file goes back to HEAD (staged or not, modified or deleted, and both sides
 * of a rename), a staged-new file is unstaged and deleted, an untracked file is removed where it is, and nothing else
 * moves — an ignored file stays and a nested repository is skipped. A path that is not an uncommitted change is refused.
 */
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
const text = (file: string) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const write = (dir: string, file: string, body: string) => {
  const target = path.join(dir, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, body);
};
const commit = (cwd: string, file: string, body: string) => {
  write(cwd, file, body);
  git(cwd, 'add', '-A');
  git(cwd, '-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', `add ${file}`);
};

let root = '';
let dir = '';

beforeAll(() => {
  root = tempDir('discard-');
  dir = path.join(root, 'repo');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  write(dir, '.gitignore', 'ignored.log\nbuild/\n');
  commit(dir, 'keep.txt', 'one\n');
  commit(dir, 'gone.txt', 'keep me\n');
  commit(dir, 'old-name.txt', 'renamed\n');
});

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('discarding uncommitted changes', () => {
  it('puts a modified file back to HEAD and leaves the others alone', async () => {
    write(dir, 'keep.txt', 'two\n');
    write(dir, 'gone.txt', 'changed\n');
    expect(await discardChanges(dir, ['keep.txt'])).toEqual({ discarded: ['keep.txt'], skipped: [] });
    expect(text(path.join(dir, 'keep.txt'))).toBe('one\n');
    expect(text(path.join(dir, 'gone.txt'))).toBe('changed\n');
    await discardChanges(dir, ['gone.txt']);
    expect(text(path.join(dir, 'gone.txt'))).toBe('keep me\n');
  });

  it('puts a staged change back too, so nothing is left in the index', async () => {
    write(dir, 'keep.txt', 'staged\n');
    git(dir, 'add', 'keep.txt');
    await discardChanges(dir, ['keep.txt']);
    expect(text(path.join(dir, 'keep.txt'))).toBe('one\n');
    expect(git(dir, 'status', '--porcelain=v1', '-uall')).toBe('');
  });

  it('brings a deleted tracked file back', async () => {
    fs.rmSync(path.join(dir, 'gone.txt'));
    expect(git(dir, 'status', '--porcelain=v1')).toContain('gone.txt');
    await discardChanges(dir, ['gone.txt']);
    expect(text(path.join(dir, 'gone.txt'))).toBe('keep me\n');
  });

  it('deletes an untracked file exactly where it is, and keeps ignored files', async () => {
    write(dir, 'fresh.txt', 'new\n');
    write(dir, 'sub/deeper/new.md', '# new\n');
    write(dir, 'ignored.log', 'do not touch\n');
    write(dir, 'build/out.txt', 'do not touch either\n');
    const outcome = await discardChanges(dir, ['fresh.txt', 'sub/deeper/new.md']);
    expect(outcome.discarded).toEqual(['fresh.txt', 'sub/deeper/new.md']);
    expect(fs.existsSync(path.join(dir, 'fresh.txt'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'sub/deeper/new.md'))).toBe(false);
    expect(text(path.join(dir, 'ignored.log'))).toBe('do not touch\n');
    expect(text(path.join(dir, 'build/out.txt'))).toBe('do not touch either\n');
  });

  it('unstages a newly added file and deletes it', async () => {
    write(dir, 'added.txt', 'brand new\n');
    git(dir, 'add', 'added.txt');
    expect(git(dir, 'status', '--porcelain=v1', '--', 'added.txt').trim()).toMatch(/^A/);
    await discardChanges(dir, ['added.txt']);
    expect(fs.existsSync(path.join(dir, 'added.txt'))).toBe(false);
    expect(git(dir, 'status', '--porcelain=v1', '--', 'added.txt').trim()).toBe('');
  });

  it('puts a rename back to its old name', async () => {
    git(dir, 'mv', 'old-name.txt', 'new-name.txt');
    await discardChanges(dir, ['new-name.txt']);
    expect(text(path.join(dir, 'old-name.txt'))).toBe('renamed\n');
    expect(fs.existsSync(path.join(dir, 'new-name.txt'))).toBe(false);
    expect(git(dir, 'status', '--porcelain=v1', '--', 'old-name.txt', 'new-name.txt').trim()).toBe('');
  });

  it('discards every uncommitted change, leaves the ignored ones and skips a nested repository', async () => {
    write(dir, 'keep.txt', 'all\n');
    fs.rmSync(path.join(dir, 'gone.txt'));
    write(dir, 'untracked.txt', 'u\n');
    write(dir, 'added.txt', 'a\n');
    git(dir, 'add', 'added.txt');
    git(dir, 'mv', 'old-name.txt', 'new-name.txt');
    write(dir, 'ignored.log', 'still here\n');
    // A nested repository is not a file of this one: `git status` lists it as one entry ending in `/`.
    fs.mkdirSync(path.join(dir, 'nested'));
    git(path.join(dir, 'nested'), 'init', '-q', '-b', 'main');
    write(dir, 'nested/inner.txt', 'other repo\n');
    const outcome = await discardChanges(dir, null);
    expect(outcome.discarded.sort()).toEqual(['added.txt', 'gone.txt', 'keep.txt', 'new-name.txt', 'untracked.txt']);
    expect(outcome.skipped).toEqual(['nested/']);
    expect(text(path.join(dir, 'keep.txt'))).toBe('one\n');
    expect(text(path.join(dir, 'gone.txt'))).toBe('keep me\n');
    expect(text(path.join(dir, 'old-name.txt'))).toBe('renamed\n');
    expect(fs.existsSync(path.join(dir, 'added.txt'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'untracked.txt'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'new-name.txt'))).toBe(false);
    expect(text(path.join(dir, 'ignored.log'))).toBe('still here\n');
    expect(text(path.join(dir, 'nested/inner.txt'))).toBe('other repo\n');
    expect(await uncommittedFiles(dir)).toEqual([expect.objectContaining({ path: 'nested/', untracked: true })]);
    fs.rmSync(path.join(dir, 'nested'), { recursive: true, force: true });
    fs.rmSync(path.join(dir, 'ignored.log'), { force: true });
    fs.rmSync(path.join(dir, 'build'), { recursive: true, force: true });
    expect(await uncommittedFiles(dir)).toEqual([]);
  });

  it('refuses a path that is not an uncommitted change of the checkout', async () => {
    await expect(discardChanges(dir, ['keep.txt'])).rejects.toMatchObject({ status: 400 });
    await expect(discardChanges(dir, ['../elsewhere.txt'])).rejects.toMatchObject({ status: 400 });
  });
});
