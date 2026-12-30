import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BranchOption, CheckoutResult, PrComments, ScopeGitRepo } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';

/**
 * The Source control tab against a real engine, real git repositories and the
 * fake gh CLI (no test reaches GitHub): the pull request of a checkout, its
 * review comments, a triage session, replies and resolves, and removing a
 * worktree only when nothing would be lost.
 */
let harness: Harness;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
const commit = (cwd: string, file: string, text: string) => {
  fs.writeFileSync(path.join(cwd, file), text);
  git(cwd, 'add', '-A');
  git(cwd, '-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', `change ${file}`);
};

describe('source control (fake gh)', () => {
  beforeAll(async () => {
    process.env.HOWLNESS_GH_STUB = path.join(import.meta.dirname, 'helpers', 'fake-gh.mjs');
    harness = await startEngine(await freePort());
  }, 90_000);

  afterAll(async () => {
    await harness?.stop();
    delete process.env.HOWLNESS_GH_STUB;
  });

  describe('pull request comments of a checkout', () => {
    let scopeId = '';
    let repoDir = '';

    beforeAll(async () => {
      repoDir = path.join(harness.workspace, 'widgets');
      fs.mkdirSync(repoDir, { recursive: true });
      git(repoDir, 'init', '-q', '-b', 'main');
      commit(repoDir, 'a.ts', 'const b = 3;\n');
      git(repoDir, 'remote', 'add', 'origin', 'https://h.example/acme/widgets.git');
      git(repoDir, 'checkout', '-q', '-b', 'feature/widgets');
      scopeId = (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: repoDir })).id;
    });

    it('finds the pull request of a folder through its origin', async () => {
      const { repos } = await harness.api<{ repos: ScopeGitRepo[] }>('GET', `/api/scopes/${scopeId}/git`);
      expect(repos[0]).toMatchObject({ sessionId: null, branch: 'feature/widgets', host: 'h.example', repo: 'acme/widgets' });
      expect(repos[0]!.pr).toMatchObject({
        number: 5, title: 'Widgets', state: 'OPEN',
        hasOpenComments: true, approvers: [{ login: 'reviewer' }],
      });
    });

    it('finds the pull request of a session\'s branch for its header chip', async () => {
      const session = await harness.api<{ id: string; branch: string | null }>('POST', `/api/scopes/${scopeId}/sessions`, { prompt: 'Say hi', title: 'PR chip' });
      expect(session.branch).toBe('feature/widgets');
      const { pr } = await harness.api<{ pr: { number: number; url: string; state: string } | null }>('GET', `/api/sessions/${session.id}/pr`);
      expect(pr).toMatchObject({ number: 5, url: 'https://h.example/acme/widgets/pull/5', state: 'OPEN' });
      await expect(harness.api('GET', '/api/sessions/nope/pr')).rejects.toThrow(/404/);
    });

    it('lists the review comments, open and handled', async () => {
      const data = await harness.api<PrComments>('GET', `/api/scopes/${scopeId}/git/comments?checkout=clone`);
      expect(data.pr).toMatchObject({ host: 'h.example', repo: 'acme/widgets', number: 5, author: 'author' });
      expect(data.complete).toBe(true);
      expect(data.items.map((item) => [item.n, item.id, item.handledBy])).toEqual([
        [1, 'PRRT_done', 'resolved'],
        [2, 'PRRT_open', null],
        [3, 'IC_1', null],
      ]);
      expect(data.items[1]).toMatchObject({ kind: 'thread', commentId: 950, path: 'src/a.ts', line: 2, author: 'reviewer' });
    });

    it('starts a triage session with the pr-comment-triage skill', async () => {
      const session = await harness.api<{ id: string; title: string; skills?: string[]; cwd: string }>('POST', `/api/scopes/${scopeId}/git/triage`, { checkout: 'clone' });
      expect(session.title).toBe('Triage PR #5 comments');
      expect(session.skills).toEqual(['pr-comment-triage']);
      expect(path.resolve(session.cwd)).toBe(path.resolve(repoDir));
      const first = await waitForItem(harness, session.id, (item) => item.kind === 'user');
      expect(first.text).toContain('- #2 · src/a.ts:2 · reviewer · 950');
      expect(first.text).toContain('- #3 · general comment · lead · 12');
      expect(first.text).not.toContain('#1 ·');
      // The comment text is read by the session itself, never pasted as the user's words.
      expect(first.text).not.toContain('Please rename b');
    });

    it('triages only the picked comments', async () => {
      const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scopeId}/git/triage`, { checkout: 'clone', ids: ['IC_1'] });
      const first = await waitForItem(harness, session.id, (item) => item.kind === 'user');
      expect(first.text).toContain('#3 · general comment');
      expect(first.text).not.toContain('#2 ·');
    });

    it('marks comments addressed, stops counting them as open, and clears the mark', async () => {
      await expect(harness.api('POST', `/api/scopes/${scopeId}/git/comments/addressed`, { checkout: 'clone', id: 'PRRT_open', kind: 'thread', commentId: 950, status: 'addressed' })).resolves.toEqual({ ok: true });
      await expect(harness.api('POST', `/api/scopes/${scopeId}/git/comments/addressed`, { checkout: 'clone', id: 'IC_1', kind: 'general', commentId: 12, status: 'addressed' })).resolves.toEqual({ ok: true });
      const marked = await harness.api<PrComments>('GET', `/api/scopes/${scopeId}/git/comments?checkout=clone`);
      expect(marked.items.find((item) => item.id === 'PRRT_open')?.addressed).toMatchObject({ status: 'addressed', manual: true });
      const { repos } = await harness.api<{ repos: ScopeGitRepo[] }>('GET', `/api/scopes/${scopeId}/git`);
      expect(repos[0]!.pr?.hasOpenComments).toBe(false);
      await expect(harness.api('POST', `/api/scopes/${scopeId}/git/triage`, { checkout: 'clone' })).rejects.toThrow(/409.*no open comments/);
      await expect(harness.api('POST', `/api/scopes/${scopeId}/git/comments/addressed`, { checkout: 'clone', id: 'PRRT_open', kind: 'thread', commentId: 950, status: null })).resolves.toEqual({ ok: true });
      await expect(harness.api('POST', `/api/scopes/${scopeId}/git/comments/addressed`, { checkout: 'clone', id: 'IC_1', kind: 'general', commentId: 12, status: null })).resolves.toEqual({ ok: true });
      const cleared = await harness.api<PrComments>('GET', `/api/scopes/${scopeId}/git/comments?checkout=clone`);
      expect(cleared.items.filter((item) => !item.handledBy).map((item) => item.id)).toEqual(['PRRT_open', 'IC_1']);
      await expect(harness.api('POST', `/api/scopes/${scopeId}/git/comments/addressed`, { checkout: 'clone', id: 'PRRT_open', kind: 'thread', status: 'nope' })).rejects.toThrow(/400/);
    });

    it('replies to a thread and a general comment, and resolves a thread', async () => {
      await expect(harness.api('POST', `/api/scopes/${scopeId}/git/reply`, { checkout: 'clone', kind: 'thread', commentId: 950, body: 'Renamed.' }))
        .resolves.toEqual({ ok: true });
      await expect(harness.api('POST', `/api/scopes/${scopeId}/git/reply`, { checkout: 'clone', kind: 'general', commentId: 12, body: 'Added one.' }))
        .resolves.toEqual({ ok: true });
      await expect(harness.api('POST', `/api/scopes/${scopeId}/git/resolve`, { checkout: 'clone', threadId: 'PRRT_open' }))
        .resolves.toEqual({ ok: true });
      await expect(harness.api('POST', `/api/scopes/${scopeId}/git/reply`, { checkout: 'clone', kind: 'thread', commentId: 950, body: '  ' }))
        .rejects.toThrow(/400/);
    });

    it('says why there is nothing to list without a GitHub remote', async () => {
      const plain = path.join(harness.workspace, 'plain');
      fs.mkdirSync(plain, { recursive: true });
      git(plain, 'init', '-q', '-b', 'main');
      commit(plain, 'x.txt', 'x\n');
      const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: plain });
      await expect(harness.api('GET', `/api/scopes/${scope.id}/git/comments?checkout=clone`)).rejects.toThrow(/409.*no GitHub remote/);
      const session = await harness.api<{ id: string }>('POST', `/api/scopes/${scope.id}/sessions`, { prompt: 'Hello', title: 'No PR' });
      expect(await harness.api<{ pr: unknown }>('GET', `/api/sessions/${session.id}/pr`)).toEqual({ pr: null });
    });
  });

  describe('fetching the remote before reading a checkout', () => {
    it('fetches on a fresh read, and in the background on a poll', async () => {
      const root = path.join(harness.workspace, 'fetch-origin');
      fs.mkdirSync(root, { recursive: true });
      const origin = path.join(root, 'origin.git');
      git(root, 'init', '-q', '--bare', '-b', 'main', origin);
      const seed = path.join(root, 'seed');
      git(root, 'clone', '-q', origin, seed);
      git(seed, 'checkout', '-q', '-b', 'main');
      commit(seed, 'a.txt', 'one\n');
      git(seed, 'push', '-q', 'origin', 'main');
      const cloneAt = (name: string) => {
        const dir = path.join(root, name);
        git(root, 'clone', '-q', origin, dir);
        return dir;
      };
      const pushCommit = (dir: string, text: string) => {
        commit(dir, 'a.txt', text);
        git(dir, 'push', '-q', 'origin', 'main');
      };
      const scopeOf = async (dir: string) => (await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: dir })).id;

      // Fresh: the fetch is awaited before the status read, so ahead/behind are right at once.
      const freshRepo = cloneAt('repo-fresh');
      const freshScope = await scopeOf(freshRepo);
      pushCommit(cloneAt('other-fresh'), 'two\n');
      const fresh = await harness.api<{ repos: ScopeGitRepo[] }>('GET', `/api/scopes/${freshScope}/git?fresh=1`);
      expect(fresh.repos[0]).toMatchObject({ branch: 'main', upstream: 'origin/main', behind: 1, ahead: 0 });

      // Background: a plain poll starts the throttled fetch and answers with the refs it has now; the next read sees it.
      const polledRepo = cloneAt('repo-polled');
      const polledScope = await scopeOf(polledRepo);
      pushCommit(cloneAt('other-polled'), 'three\n');
      const first = await harness.api<{ repos: ScopeGitRepo[] }>('GET', `/api/scopes/${polledScope}/git`);
      expect(first.repos[0]).toMatchObject({ branch: 'main', upstream: 'origin/main' });
      await harness.waitFor(async () => {
        const { repos } = await harness.api<{ repos: ScopeGitRepo[] }>('GET', `/api/scopes/${polledScope}/git`);
        return repos[0]?.behind === 1 ? true : null;
      }, 15_000);
    }, 30_000);

    it('still reads the status when the remote cannot be fetched', async () => {
      const root = path.join(harness.workspace, 'fetch-bad-remote');
      fs.mkdirSync(root, { recursive: true });
      const repoDir = path.join(root, 'repo');
      fs.mkdirSync(repoDir, { recursive: true });
      git(repoDir, 'init', '-q', '-b', 'main');
      commit(repoDir, 'a.txt', 'one\n');
      git(repoDir, 'remote', 'add', 'origin', path.join(root, 'missing-origin.git'));
      const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: repoDir });
      const { repos } = await harness.api<{ repos: ScopeGitRepo[] }>('GET', `/api/scopes/${scope.id}/git?fresh=1`);
      expect(repos[0]).toMatchObject({ branch: 'main', behind: 0 });
      expect(repos[0]!.error).toBeUndefined();
    }, 30_000);
  });

  describe('switching the branch of a checkout', () => {
    it('lists local and remote-only branches, switches, and starts a session when git refuses', async () => {
      const root = path.join(harness.workspace, 'switch');
      fs.mkdirSync(root, { recursive: true });
      const origin = path.join(root, 'origin.git');
      git(root, 'init', '-q', '--bare', '-b', 'main', origin);
      const seed = path.join(root, 'seed');
      git(root, 'clone', '-q', origin, seed);
      git(seed, 'checkout', '-q', '-b', 'main');
      commit(seed, 'a.ts', 'one\n');
      git(seed, 'checkout', '-q', '-b', 'feature/remote-only');
      commit(seed, 'a.ts', 'remote\n');
      git(seed, 'push', '-q', 'origin', 'main', 'feature/remote-only');
      const repoDir = path.join(root, 'repo');
      git(root, 'clone', '-q', origin, repoDir);
      git(repoDir, 'branch', 'feature/local');
      git(repoDir, 'checkout', '-q', 'feature/local');
      commit(repoDir, 'a.ts', 'local\n');
      git(repoDir, 'checkout', '-q', 'main');
      const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: repoDir });

      const { branches } = await harness.api<{ branches: BranchOption[] }>('GET', `/api/scopes/${scope.id}/git/branches`);
      expect(branches).toEqual(expect.arrayContaining([
        { name: 'main', current: true, remoteOnly: false },
        { name: 'feature/local', current: false, remoteOnly: false },
        { name: 'feature/remote-only', current: false, remoteOnly: true },
      ]));

      const moved = await harness.api<CheckoutResult>('POST', `/api/scopes/${scope.id}/git/checkout`, { branch: 'feature/remote-only' });
      expect(moved).toEqual({ ok: true, branch: 'feature/remote-only' });
      expect(git(repoDir, 'branch', '--show-current').trim()).toBe('feature/remote-only');
      await expect(harness.api('POST', `/api/scopes/${scope.id}/git/checkout`, { branch: 'nope' })).rejects.toThrow(/400.*no branch "nope"/i);

      // An uncommitted change that the other branch also changes: git refuses, so a session takes over.
      fs.writeFileSync(path.join(repoDir, 'a.ts'), 'mine\n');
      const refused = await harness.api<CheckoutResult>('POST', `/api/scopes/${scope.id}/git/checkout`, { branch: 'feature/local' });
      if (refused.ok) throw new Error('the switch should have been refused');
      expect(refused.error).toMatch(/overwritten|local changes/i);
      expect(git(repoDir, 'branch', '--show-current').trim()).toBe('feature/remote-only');
      expect(fs.readFileSync(path.join(repoDir, 'a.ts'), 'utf8')).toBe('mine\n');
      expect(refused.session.title).toBe('Switch to feature/local');
      const first = await waitForItem(harness, refused.session.id, (item) => item.kind === 'user');
      expect(first.text).toContain('feature/local');
      expect(first.text).toContain('Never discard changes');

      // The session header follows the folder's HEAD, however it was switched. The branch a summary carries is read
      // from the folder with a short cache (HEAD_BRANCH_TTL_MS in git.ts): a switch made inside the app is republished
      // at once, an external checkout shows up when that cache expires.
      git(repoDir, 'checkout', '-q', '-f', 'main');
      await harness.waitFor(async () => {
        const state = await harness.api<{ sessions: Array<{ id: string; branch: string | null }> }>('GET', '/api/state');
        return state.sessions.find((item) => item.id === refused.session.id)?.branch === 'main' ? true : null;
      });
    }, 20_000);

    it('starts the sort-it-out session for a missing branch only when asked', async () => {
      const root = path.join(harness.workspace, 'switch-missing');
      fs.mkdirSync(root, { recursive: true });
      const repoDir = path.join(root, 'repo');
      fs.mkdirSync(repoDir, { recursive: true });
      git(repoDir, 'init', '-q', '-b', 'main');
      commit(repoDir, 'a.ts', 'one\n');
      const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: repoDir });
      await expect(harness.api('POST', `/api/scopes/${scope.id}/git/checkout`, { branch: 'feature/missing' })).rejects.toThrow(/400.*no branch "feature\/missing"/i);
      // The change picker proposes a change's branch, which the checkout may not have yet: it gets the session.
      const missing = await harness.api<CheckoutResult>('POST', `/api/scopes/${scope.id}/git/checkout`, { branch: 'feature/missing', startSessionOnInvalid: true });
      if (missing.ok) throw new Error('the switch should have been refused');
      expect(missing.error).toMatch(/no branch "feature\/missing"/i);
      expect(missing.session.title).toBe('Switch to feature/missing');
      expect(git(repoDir, 'branch', '--show-current').trim()).toBe('main');
      const first = await waitForItem(harness, missing.session.id, (item) => item.kind === 'user');
      expect(first.text).toContain('feature/missing');
    }, 20_000);
  });

  describe('removing a session worktree', () => {
    it('refuses while files are uncommitted, allows it when everything is on the remote, and keeps the session readable', async () => {
      const root = path.join(harness.workspace, 'wt-remote');
      fs.mkdirSync(root, { recursive: true });
      const origin = path.join(root, 'origin.git');
      git(root, 'init', '-q', '--bare', '-b', 'main', origin);
      const seed = path.join(root, 'seed');
      git(root, 'clone', '-q', origin, seed);
      git(seed, 'checkout', '-q', '-b', 'main');
      commit(seed, 'README.md', '# demo\n');
      git(seed, 'push', '-q', 'origin', 'main');
      const repoDir = path.join(root, 'repo');
      git(root, 'clone', '-q', origin, repoDir);
      const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: repoDir });

      const session = await harness.api<{ id: string; worktree?: string | null }>('POST', `/api/scopes/${scope.id}/sessions`, {
        prompt: 'Work in a worktree.', title: 'Worktree work', worktree: true,
      });
      const worktree = session.worktree!;
      expect(fs.existsSync(worktree)).toBe(true);
      await waitForItem(harness, session.id, (item) => item.kind === 'assistant');
      await harness.waitFor(async () => {
        const state = await harness.api<{ sessions: Array<{ id: string; state: string }> }>('GET', '/api/state');
        return state.sessions.find((item) => item.id === session.id && item.state !== 'running') ?? null;
      });

      fs.writeFileSync(path.join(worktree, 'draft.txt'), 'wip\n');
      await expect(harness.api('DELETE', `/api/sessions/${session.id}/worktree`)).rejects.toThrow(/409.*1 uncommitted file/);

      commit(worktree, 'draft.txt', 'wip\n');
      await expect(harness.api('DELETE', `/api/sessions/${session.id}/worktree`)).rejects.toThrow(/409.*1 commit is not on the remote: push howl\//);

      git(worktree, 'push', '-q', 'origin', 'HEAD');
      await harness.api('DELETE', `/api/sessions/${session.id}/worktree`);
      expect(fs.existsSync(worktree)).toBe(false);

      const { repos } = await harness.api<{ repos: ScopeGitRepo[] }>('GET', `/api/scopes/${scope.id}/git`);
      expect(repos.map((repo) => repo.sessionId)).toEqual([null]);
      // The chat stays, but there is no checkout left to continue in.
      expect((await harness.api<{ items: unknown[] }>('GET', `/api/sessions/${session.id}/chat`)).items.length).toBeGreaterThan(0);
      await expect(harness.api('POST', `/api/sessions/${session.id}/message`, { text: 'more' })).rejects.toThrow(/409.*worktree was removed/);
    });
  });

  describe('discarding uncommitted changes', () => {
    it('discards one file or all of them, keeps the ignored ones, and refuses a path outside the checkout', async () => {
      const repoDir = path.join(harness.workspace, 'discard-repo');
      fs.mkdirSync(repoDir, { recursive: true });
      git(repoDir, 'init', '-q', '-b', 'main');
      commit(repoDir, 'keep.txt', 'one\n');
      commit(repoDir, 'gone.txt', 'stay\n');
      fs.writeFileSync(path.join(repoDir, '.gitignore'), 'ignored.log\n');
      git(repoDir, 'add', '-A');
      git(repoDir, '-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', 'ignore');
      const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: repoDir });

      fs.writeFileSync(path.join(repoDir, 'keep.txt'), 'two\n');
      fs.rmSync(path.join(repoDir, 'gone.txt'));
      fs.writeFileSync(path.join(repoDir, 'fresh.txt'), 'new\n');
      fs.writeFileSync(path.join(repoDir, 'ignored.log'), 'keep me\n');

      const files = await harness.api<{ files: Array<{ path: string }> }>('GET', `/api/scopes/${scope.id}/git/files`);
      expect(files.files.map((file) => file.path)).toEqual(['fresh.txt', 'gone.txt', 'keep.txt']);

      // A path outside the checkout is refused, and so is one that is not an uncommitted change.
      await expect(harness.api('POST', `/api/scopes/${scope.id}/git/discard`, { path: '../outside.txt' })).rejects.toThrow(/400.*path must be inside the checkout/);
      await expect(harness.api('POST', `/api/scopes/${scope.id}/git/discard`, { path: 'nope.txt' })).rejects.toThrow(/400.*not an uncommitted change/);

      const one = await harness.api<{ discarded: string[]; skipped: string[] }>('POST', `/api/scopes/${scope.id}/git/discard`, { path: 'keep.txt' });
      expect(one).toEqual({ discarded: ['keep.txt'], skipped: [] });
      expect(fs.readFileSync(path.join(repoDir, 'keep.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('one\n');
      expect(fs.existsSync(path.join(repoDir, 'gone.txt'))).toBe(false);

      const all = await harness.api<{ discarded: string[]; skipped: string[] }>('POST', `/api/scopes/${scope.id}/git/discard`, {});
      expect(all.skipped).toEqual([]);
      expect([...all.discarded].sort()).toEqual(['fresh.txt', 'gone.txt']);
      expect(fs.readFileSync(path.join(repoDir, 'gone.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('stay\n');
      expect(fs.existsSync(path.join(repoDir, 'fresh.txt'))).toBe(false);
      expect(fs.readFileSync(path.join(repoDir, 'ignored.log'), 'utf8')).toBe('keep me\n');
      const after = await harness.api<{ files: unknown[] }>('GET', `/api/scopes/${scope.id}/git/files`);
      expect(after.files).toEqual([]);
    });
  });
});
