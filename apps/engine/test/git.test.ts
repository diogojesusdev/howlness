import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseRemoteUrl, remoteRepo, unpushedCount, worktreeRemovalBlock } from '../src/git.js';
import { tempDir } from './helpers/tmp.js';

describe('remote URLs', () => {
  it('reads host and owner/name from https, ssh and scp forms', () => {
    expect(parseRemoteUrl('https://github.com/acme/widgets.git')).toEqual({ host: 'github.com', repo: 'acme/widgets' });
    expect(parseRemoteUrl('https://user@bmw.ghe.com/Team/my.repo')).toEqual({ host: 'bmw.ghe.com', repo: 'Team/my.repo' });
    expect(parseRemoteUrl('git@github.com:acme/widgets.git')).toEqual({ host: 'github.com', repo: 'acme/widgets' });
    expect(parseRemoteUrl('ssh://git@GitHub.com:22/acme/widgets.git\n')).toEqual({ host: 'github.com', repo: 'acme/widgets' });
  });

  it('rejects local paths and URLs that are not owner/name', () => {
    expect(parseRemoteUrl('C:\\repos\\widgets')).toBeNull();
    expect(parseRemoteUrl('/srv/git/widgets.git')).toBeNull();
    expect(parseRemoteUrl('https://github.com/acme')).toBeNull();
    expect(parseRemoteUrl('https://github.com/acme/widgets/pull/5')).toBeNull();
  });
});

/**
 * Removing a worktree is allowed only when nothing would be lost (MAI's rule):
 * no uncommitted file and every commit on a remote branch. Real repositories:
 * a bare "origin", a clone of it and a worktree cut from the clone.
 */
describe('safe worktree removal', () => {
  let root = '';
  let clone = '';
  let worktree = '';
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const commit = (cwd: string, file: string, text: string) => {
    fs.writeFileSync(path.join(cwd, file), text);
    git(cwd, 'add', '-A');
    git(cwd, '-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', `change ${file}`);
  };

  beforeAll(() => {
    root = tempDir('git-removal-');
    const origin = path.join(root, 'origin.git');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    clone = path.join(root, 'clone');
    git(root, 'clone', '-q', origin, clone);
    git(clone, 'checkout', '-q', '-b', 'main');
    commit(clone, 'README.md', '# demo\n');
    git(clone, 'push', '-q', 'origin', 'main');
    worktree = path.join(root, 'wt');
    git(clone, 'worktree', 'add', '-q', '-b', 'howl/feature', worktree, 'origin/main');
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('allows an unpublished branch that has no commits of its own', async () => {
    expect(await unpushedCount(worktree)).toBe(0);
    expect(await worktreeRemovalBlock(worktree)).toBeNull();
  });

  it('refuses uncommitted files, and says how many', async () => {
    fs.writeFileSync(path.join(worktree, 'draft.txt'), 'wip\n');
    expect(await worktreeRemovalBlock(worktree)).toBe('The worktree has 1 uncommitted file: commit and push, or discard them first.');
  });

  it('refuses commits that are on no remote, naming the branch to push', async () => {
    commit(worktree, 'draft.txt', 'done\n');
    expect(await unpushedCount(worktree)).toBe(1);
    expect(await worktreeRemovalBlock(worktree)).toBe('1 commit is not on the remote: push howl/feature first.');
  });

  it('allows it again once the branch is pushed', async () => {
    git(worktree, 'push', '-q', 'origin', 'howl/feature');
    expect(await worktreeRemovalBlock(worktree)).toBeNull();
  });

  it('reads the GitHub repository of a folder from its origin', async () => {
    git(clone, 'remote', 'set-url', 'origin', 'git@github.com:acme/widgets.git');
    expect(await remoteRepo(clone)).toEqual({ host: 'github.com', repo: 'acme/widgets' });
  });
});
