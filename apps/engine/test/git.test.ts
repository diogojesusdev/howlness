import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectDefaultBranchCached, headBranchSync, installPushGuard, invalidateHeadBranch, parseRemoteUrl, remoteRepo, repoStatus, sameRemote, unpushedCount, worktreeRemovalBlock } from '../src/git.js';
import { tempDir } from './helpers/tmp.js';

describe('remote URLs', () => {
  it('reads host and owner/name from https, ssh and scp forms', () => {
    expect(parseRemoteUrl('https://github.com/acme/widgets.git')).toEqual({ host: 'github.com', repo: 'acme/widgets' });
    expect(parseRemoteUrl('https://user@acme.ghe.com/Team/my.repo')).toEqual({ host: 'acme.ghe.com', repo: 'Team/my.repo' });
    expect(parseRemoteUrl('git@github.com:acme/widgets.git')).toEqual({ host: 'github.com', repo: 'acme/widgets' });
    expect(parseRemoteUrl('ssh://git@GitHub.com:22/acme/widgets.git\n')).toEqual({ host: 'github.com', repo: 'acme/widgets' });
    expect(parseRemoteUrl('ssh://git@github.com/acme/widgets')).toEqual({ host: 'github.com', repo: 'acme/widgets' });
    expect(parseRemoteUrl('git@GitHub.com:Acme/Widgets.GIT')).toEqual({ host: 'github.com', repo: 'Acme/Widgets' });
  });

  it('matches a parsed remote ignoring host/repo case and a .git suffix', () => {
    expect(sameRemote(parseRemoteUrl('https://user@H.EXAMPLE/Acme/Widgets.git'), 'h.example', 'acme/widgets')).toBe(true);
    expect(sameRemote(parseRemoteUrl('git@h.example:Acme/Widgets'), 'H.EXAMPLE', 'acme/widgets.git')).toBe(true);
    expect(sameRemote(parseRemoteUrl('git@h.example:acme/other.git'), 'h.example', 'acme/widgets')).toBe(false);
    expect(sameRemote(null, 'h.example', 'acme/widgets')).toBe(false);
  });

  it('rejects local paths and URLs that are not owner/name', () => {
    expect(parseRemoteUrl('C:\\repos\\widgets')).toBeNull();
    expect(parseRemoteUrl('/srv/git/widgets.git')).toBeNull();
    expect(parseRemoteUrl('https://github.com/acme')).toBeNull();
    expect(parseRemoteUrl('https://github.com/acme/widgets/pull/5')).toBeNull();
  });
});

/**
 * Removing a worktree is allowed only when nothing would be lost (the legacy tool's rule):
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

/**
 * The checkout's status: one `git status --porcelain=v2 --branch` answers branch, upstream, ahead/behind and the
 * changed files, and the answer is reused for a couple of seconds because every session asks on every turn.
 */
describe('repository status', () => {
  let root = '';
  let clone = '';
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const commit = (cwd: string, file: string, text: string) => {
    fs.writeFileSync(path.join(cwd, file), text);
    git(cwd, 'add', '-A');
    git(cwd, '-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', `change ${file}`);
  };

  beforeAll(() => {
    root = tempDir('git-status-');
    const origin = path.join(root, 'origin.git');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    clone = path.join(root, 'clone');
    git(root, 'clone', '-q', origin, clone);
    git(clone, 'checkout', '-q', '-b', 'main');
    commit(clone, 'README.md', '# demo\n');
    git(clone, 'push', '-q', 'origin', 'main');
    git(clone, 'branch', '--set-upstream-to=origin/main', 'main');
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('reads the branch, its upstream, ahead/behind and the changed files', async () => {
    expect(await repoStatus(clone, { fresh: true })).toMatchObject({
      branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, changed: 0, detached: false, unpublished: false,
    });
    commit(clone, 'a.ts', 'const a = 1;\n');
    fs.writeFileSync(path.join(clone, 'draft.txt'), 'wip\n');
    expect(await repoStatus(clone, { fresh: true })).toMatchObject({ branch: 'main', ahead: 1, behind: 0, changed: 1 });
  });

  it('names a detached HEAD by its commit', async () => {
    const head = git(clone, 'rev-parse', '--short', 'HEAD').trim();
    git(clone, 'checkout', '-q', '--detach');
    expect(await repoStatus(clone, { fresh: true })).toMatchObject({ detached: true, branch: `detached@${head}` });
    git(clone, 'checkout', '-q', 'main');
  });

  it('fills the default branch in from the cached detection, unless the caller passes one', async () => {
    expect(await detectDefaultBranchCached(clone)).toBe('main');
    expect(await repoStatus(clone, { fresh: true })).toMatchObject({ defaultBranch: 'main' });
    expect(await repoStatus(clone, { defaultBranch: null, fresh: true })).toMatchObject({ defaultBranch: null });
  });

  it('reuses an answer for a moment, and reads the disk again when asked to', async () => {
    const first = await repoStatus(clone, { fresh: true });
    expect(first.changed).toBe(1);
    fs.rmSync(path.join(clone, 'draft.txt'));
    // The disk changed, the answer has not: eight sessions asking at once share one git process instead of eight.
    expect((await repoStatus(clone)).changed).toBe(first.changed);
    expect((await repoStatus(clone, { fresh: true })).changed).toBe(first.changed - 1);
  });

  it('answers for a folder inside a repository, not only its root', async () => {
    const nested = path.join(clone, 'nested', 'deeper');
    fs.mkdirSync(nested, { recursive: true });
    expect(await repoStatus(nested, { fresh: true })).toMatchObject({ branch: 'main', detached: false });
  });
});

/**
 * The pre-push guard still refuses deletes, force pushes and branches other than
 * the checked-out one, but the default branch is no longer refused: landing
 * pushes main from the primary checkout that has it checked out.
 */
describe('push guard', () => {
  let root = '';
  let origin = '';
  let clone = '';
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'safe.bareRepository=all', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  const commit = (file: string, text: string) => {
    fs.writeFileSync(path.join(clone, file), text);
    git(clone, 'add', '-A');
    git(clone, '-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', `change ${file}`);
  };
  /** The stderr of a push the hook refused, or null when it went through. */
  const pushError = (...args: string[]): string | null => {
    try {
      git(clone, 'push', ...args);
      return null;
    } catch (error) {
      return String((error as { stderr?: string }).stderr ?? '');
    }
  };

  beforeAll(() => {
    root = tempDir('git-guard-');
    origin = path.join(root, 'origin.git');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    clone = path.join(root, 'clone');
    git(root, 'clone', '-q', origin, clone);
    git(clone, 'checkout', '-q', '-b', 'main');
    commit('README.md', '# demo\n');
    installPushGuard(clone);
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('writes a hook that no longer refuses the default branch', () => {
    const hook = fs.readFileSync(path.join(clone, '.git', 'hooks', 'pre-push'), 'utf8');
    expect(hook).not.toContain('protected=');
    expect(hook).not.toContain('pushing $branch is not allowed');
    expect(hook).not.toContain('never default');
  });

  it('keeps the delete, force and checked-out-branch refusals in the hook', () => {
    const hook = fs.readFileSync(path.join(clone, '.git', 'hooks', 'pre-push'), 'utf8');
    expect(hook).toContain('howlness: deleting branches is not allowed');
    expect(hook).toContain('howlness: force pushes are not allowed');
    expect(hook).toContain('can be pushed from this worktree');
  });

  it('lets the checked-out default branch push to origin', () => {
    expect(pushError('origin', 'main')).toBeNull();
    expect(git(origin, 'rev-parse', 'main')).toBe(git(clone, 'rev-parse', 'HEAD'));
  });

  it('still refuses a force push', () => {
    commit('README.md', '# demo 2\n');
    expect(pushError('origin', 'main')).toBeNull();
    git(clone, 'reset', '-q', '--hard', 'HEAD~1');
    expect(pushError('--force', 'origin', 'main')).toContain('howlness: force pushes are not allowed');
  });

  it('still refuses deleting a branch', () => {
    git(clone, 'checkout', '-q', '-b', 'howl/scratch');
    commit('scratch.txt', 'scratch\n');
    expect(pushError('origin', 'howl/scratch')).toBeNull();
    expect(pushError('origin', '--delete', 'howl/scratch')).toContain('howlness: deleting branches is not allowed');
  });

  it('still refuses a branch other than the checked-out one', () => {
    // A new remote name, so git's own non-fast-forward check cannot answer before the hook does.
    expect(pushError('origin', 'main:refs/heads/elsewhere')).toContain('howlness: only howl/scratch can be pushed from this worktree, not elsewhere');
  });
});

describe('fileDiff', () => {
  it('compares one file with HEAD or with the branch base, and labels added and deleted files', async () => {
    const { fileDiff } = await import('../src/git.js');
    const dir = tempDir('howlness-filediff-');
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    fs.writeFileSync(path.join(dir, 'gone.txt'), 'bye\n');
    git('add', '-A');
    git('commit', '-qm', 'base');
    git('checkout', '-q', '-b', 'feature');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
    git('commit', '-qam', 'branch');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\nthree\n');
    fs.rmSync(path.join(dir, 'gone.txt'));
    fs.writeFileSync(path.join(dir, 'new.txt'), 'fresh\n');

    const head = await fileDiff(dir, 'a.txt', 'head');
    expect(head.status).toBe('modified');
    expect(head.patch).toContain('+three');
    expect(head.patch).not.toContain('+two');
    const base = await fileDiff(dir, 'a.txt', 'base');
    expect(base.against).toBe('main');
    expect(base.patch).toContain('+two');
    expect(base.patch).toContain('+three');
    expect((await fileDiff(dir, 'gone.txt', 'head')).status).toBe('deleted');
    const added = await fileDiff(dir, 'new.txt', 'base');
    expect(added.status).toBe('added');
    expect(added.patch).toContain('+fresh');
  });
});

describe('uncommittedFiles', () => {
  it('lists staged, unstaged, deleted and untracked files with their line counts', async () => {
    const { uncommittedFiles } = await import('../src/git.js');
    const dir = tempDir('howlness-uncommitted-');
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    fs.writeFileSync(path.join(dir, 'gone.txt'), 'bye\n');
    fs.writeFileSync(path.join(dir, 'staged.txt'), 'x\n');
    git('add', '-A');
    git('commit', '-qm', 'base');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
    fs.rmSync(path.join(dir, 'gone.txt'));
    fs.writeFileSync(path.join(dir, 'staged.txt'), 'y\n');
    git('add', 'staged.txt');
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'sub', 'new.txt'), 'a\nb\nc\n');

    const files = await uncommittedFiles(dir);
    expect(files.map((file) => [file.path, file.status, file.untracked, file.staged, file.added, file.removed])).toEqual([
      ['a.txt', 'M', false, false, 1, 0],
      ['gone.txt', 'D', false, false, 0, 1],
      ['staged.txt', 'M', false, true, 1, 1],
      ['sub/new.txt', 'A', true, false, 3, 0],
    ]);
  });
});

describe('headBranchSync', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  const repoAt = (prefix: string) => {
    const root = tempDir(prefix);
    const repo = path.join(root, 'repo');
    fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
    git(repo, 'add', '-A');
    git(repo, '-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', 'a');
    return { root, repo };
  };

  it('follows a checkout, a subfolder, a linked worktree and a detached HEAD', () => {
    const { root, repo } = repoAt('git-head-');
    expect(headBranchSync(repo)).toBe('main');
    git(repo, 'checkout', '-q', '-b', 'feature/x');
    expect(headBranchSync(repo, { fresh: true })).toBe('feature/x');
    expect(headBranchSync(path.join(repo, 'sub'))).toBe('feature/x');
    const wt = path.join(root, 'wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'howl/y', wt);
    expect(headBranchSync(wt)).toBe('howl/y');
    git(repo, 'checkout', '-q', '--detach');
    expect(headBranchSync(repo, { fresh: true })).toMatch(/^detached@[0-9a-f]{7}$/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('reuses the branch within its TTL instead of walking the folder for every summary', () => {
    const { root, repo } = repoAt('git-head-cache-');
    expect(headBranchSync(repo)).toBe('main');
    git(repo, 'checkout', '-q', '-b', 'feature/cached');
    // Still the cached answer: the walk did not happen again.
    expect(headBranchSync(repo)).toBe('main');
    // fresh reads the disk now (an agentic hook comparing before and after a switch).
    expect(headBranchSync(repo, { fresh: true })).toBe('feature/cached');
    // Forgetting the entry (a checkout done in the app, then its sessions republished) reads the disk again.
    git(repo, 'checkout', '-q', '-b', 'feature/next');
    invalidateHeadBranch(repo);
    expect(headBranchSync(repo)).toBe('feature/next');
    // The window passes: the cached answer is not reused any more.
    git(repo, 'checkout', '-q', '-b', 'feature/later');
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 2500;
      expect(headBranchSync(repo)).toBe('feature/later');
    } finally {
      Date.now = realNow;
      invalidateHeadBranch(repo);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
