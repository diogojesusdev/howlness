import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PullRequest, RepoTarget, Scope, SessionSummary } from '@howlness/protocol';
import { scopeIdOf } from '../../src/scopes.js';
import {
  checkoutState,
  describeTargets,
  ensureBranchWorktree,
  NO_REPOS_PICKED,
  openPrGate,
  originOf,
  parseRemote,
  parseReposMd,
  readBranch,
  readRepoEntries,
  repoTarget,
  repoTargetKey,
  reposMdSuggestions,
  sanitizeRepoTargets,
  scopeIdOfTarget,
  scopeOfTarget,
  TargetRepos,
  validBranchName,
  workspaceReposOf,
  type RepoSettings,
} from '../../src/features/openspec/repos.js';
import { changeRef, StageRunner, type RunnerDeps } from '../../src/features/openspec/runner.js';
import { changeDetail } from '../../src/features/openspec/changes.js';
import { readSchema } from '../../src/features/openspec/schema.js';
import { OpenSpecState } from '../../src/features/openspec/state.js';
import { committedRepo } from '../helpers/git-repo.js';
import { tempDir, repoRoot } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

// The temp folders live inside this repository: git must not find howlness's own repo above them.
process.env.GIT_CEILING_DIRECTORIES = path.join(repoRoot, '.test-tmp');

const git = (dir: string, args: string[], date = '2026-01-01T00:00:00Z') => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
  stdio: 'pipe', windowsHide: true, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
}).toString().trim();

/** A git repo with one commit on main (at `date`). */
function makeRepo(dir: string, date = '2026-01-01T00:00:00Z', remote: string | null = null): string {
  return committedRepo(dir, { date, remote });
}

const folderScope = (id: string, dir: string, extra: Partial<Scope> = {}): Scope => ({ id, kind: 'folder', label: path.basename(dir), path: dir, addedAt: '2026-12-01T00:00:00Z', ...extra });

/** The scope a target is, with the id the setup derives from it (that is how a target finds its workspace). */
const scopeFor = (target: RepoTarget, label?: string): Scope => (target.kind === 'folder'
  ? folderScope(scopeIdOfTarget(target), target.path, { ...(label ? { label } : {}) })
  : { id: scopeIdOfTarget(target), kind: 'repo', label: label ?? target.repo.split('/')[1]!, path: path.join('/clones', target.repo), host: target.host, repo: target.repo, addedAt: '', clone: { state: 'ready' } });

/** The per-scope OpenSpec settings the repo setup writes to, in memory (the real one is a JSON file). */
function memorySettings(): RepoSettings & { all: (scopeId: string) => { repos: RepoTarget[]; changeRepos: Record<string, RepoTarget[]> } } {
  const repos = new Map<string, RepoTarget[]>();
  const changes = new Map<string, Record<string, RepoTarget[]>>();
  const mapOf = (scopeId: string) => {
    const found = changes.get(scopeId);
    if (found) return found;
    const empty: Record<string, RepoTarget[]> = {};
    changes.set(scopeId, empty);
    return empty;
  };
  return {
    repos: (scopeId) => repos.get(scopeId) ?? [],
    changeRepos: (scopeId, change) => mapOf(scopeId)[change] ?? [],
    setRepos: (scopeId, value) => {
      const next = sanitizeRepoTargets(value);
      repos.set(scopeId, next);
      return { repos: next };
    },
    setChangeRepos: (scopeId, change, value) => {
      const map = mapOf(scopeId);
      const next = sanitizeRepoTargets(value);
      if (next.length) map[change] = next;
      else delete map[change];
    },
    pruneChangeRepos: () => undefined,
    all: (scopeId) => ({ repos: repos.get(scopeId) ?? [], changeRepos: mapOf(scopeId) }),
  };
}

describe('repo targets', () => {
  it('takes a folder path or a host and owner/name, and nothing else', () => {
    expect(repoTarget({ kind: 'folder', path: ' C:/code/app ' })).toEqual({ kind: 'folder', path: 'C:/code/app' });
    expect(repoTarget({ kind: 'repo', host: 'GitHub.COM', repo: 'acme/api.git' })).toEqual({ kind: 'repo', host: 'github.com', repo: 'acme/api' });
    expect(repoTarget({ kind: 'repo', host: 'github.com', repo: 'acme' })).toBeNull();
    expect(repoTarget({ kind: 'folder', path: '   ' })).toBeNull();
    expect(repoTarget({ kind: 'other', path: 'C:/x' })).toBeNull();
    expect(repoTarget(null)).toBeNull();
  });

  it('gives the same key (and the same scope id) for the same target, whatever the case of a Windows path', () => {
    const a = { kind: 'folder', path: path.resolve('/code/App') } as const;
    expect(repoTargetKey(a)).toBe(repoTargetKey({ kind: 'folder', path: path.resolve('/code/App') + path.sep }));
    expect(repoTargetKey({ kind: 'repo', host: 'GitHub.com', repo: 'Acme/API' })).toBe('repo:github.com/acme/api');
    // The scope id follows from the target: a target that is not added yet can still be shown, and added again later as the same repo.
    const target: RepoTarget = { kind: 'repo', host: 'github.com', repo: 'acme/api' };
    expect(scopeIdOfTarget(target)).toBe(scopeIdOf({ kind: 'repo', host: 'github.com', repo: 'acme/api' }));
    const scope = { id: scopeIdOfTarget(target), kind: 'repo', label: 'api', path: '/clones/api', host: 'github.com', repo: 'acme/api', addedAt: '' } as Scope;
    expect(scopeOfTarget(target, [scope])).toBe(scope);
    expect(scopeOfTarget({ kind: 'repo', host: 'github.com', repo: 'acme/web' }, [scope])).toBeNull();
  });

  it('takes the branch clarify.md records, in its usual forms, else feat/<change>', () => {
    expect(readBranch('- Source: PROJ-42\n- Branch: feat/harden-auth\n', 'harden-auth')).toEqual({ branch: 'feat/harden-auth', source: 'clarify' });
    expect(readBranch('**Branch:** `fix/PROJ-7-login`', 'x').branch).toBe('fix/PROJ-7-login');
    expect(readBranch('## Branch\n\n- `feature/abc`\n', 'x').branch).toBe('feature/abc');
    expect(readBranch('- Branch: <the branch>\n', 'add-thing')).toEqual({ branch: 'feat/add-thing', source: 'default' });
    expect(readBranch(null, 'add-thing')).toEqual({ branch: 'feat/add-thing', source: 'default' });
    for (const bad of ['', '-x', 'a..b', 'a/', 'a.lock', 'a b', 'a//b', 'x'.repeat(121)]) expect(validBranchName(bad)).toBe(false);
    for (const good of ['feat/x', 'PROJ-1_fix', 'release/1.2']) expect(validBranchName(good)).toBe(true);
  });

  it('parses remotes and reads origin from .git/config', () => {
    expect(parseRemote('https://github.com/acme/api.git')).toEqual({ host: 'github.com', repo: 'acme/api' });
    expect(parseRemote('git@ghe.example.com:acme/web')).toEqual({ host: 'ghe.example.com', repo: 'acme/web' });
    expect(parseRemote('ssh://git@host.example:2222/acme/x.git')).toEqual({ host: 'host.example', repo: 'acme/x' });
    expect(parseRemote('../local/path')).toBeNull();
    const dir = makeRepo(tempDir('origin-'), undefined, 'https://h.example/acme/specs.git');
    try {
      expect(originOf(dir)).toBe('https://h.example/acme/specs.git');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the one-time REPOS.md prefill', () => {
  it('reads REPOS.md tables and bullets, and REPOS.local.md overrides the paths', () => {
    expect(parseReposMd('# Repos\n\n| Name | Local path | Remote |\n|---|---|---|\n| fixture-app | ../fixture-app | https://github.com/acme/fixture-app |\n| `api` | n/a | |\n'))
      .toEqual([{ name: 'fixture-app', path: '../fixture-app', remote: 'https://github.com/acme/fixture-app' }, { name: 'api', path: null, remote: null }]);
    expect(parseReposMd('- **web**: ../web\n- api — `C:/code/api`\n- not a repo line\n')).toEqual([{ name: 'web', path: '../web', remote: null }, { name: 'api', path: 'C:/code/api', remote: null }]);
    const store = tempDir('repos-md-');
    try {
      fs.writeFileSync(path.join(store, 'REPOS.md'), '| Name | Local path |\n|---|---|\n| a | ../a |\n| b | ../b |\n');
      fs.writeFileSync(path.join(store, 'REPOS.local.md'), '| Name | Local path |\n|---|---|\n| b | D:/mine/b |\n| c | ../c |\n');
      expect(readRepoEntries(store).map((entry) => `${entry.name}=${entry.path}`)).toEqual(['a=../a', 'b=D:/mine/b', 'c=../c']);
    } finally {
      fs.rmSync(store, { recursive: true, force: true });
    }
  });

  it('turns paths into folder targets, remotes into repo targets, and names what it cannot resolve', () => {
    const store = tempDir('repos-md-targets-');
    try {
      fs.writeFileSync(path.join(store, 'REPOS.md'), [
        '| Name | Local path | Remote |',
        '|---|---|---|',
        `| app | ${path.join(store, 'app')} | |`,
        '| api | n/a | https://github.com/acme/api.git |',
        '| ghost | n/a | n/a |',
      ].join('\n'));
      fs.mkdirSync(path.join(store, 'app'));
      fs.writeFileSync(path.join(store, 'REPOS.md'), [
        '| Name | Local path | Remote |',
        '|---|---|---|',
        `| app | ${path.join(store, 'app')} | |`,
        '| api | n/a | https://github.com/acme/api.git |',
        '| ghost | n/a | n/a |',
        '| elsewhere | ../../../not/here | |',
      ].join('\n'));
      const result = reposMdSuggestions(store);
      expect(result.repos).toEqual([
        { kind: 'folder', path: path.resolve(store, 'app') },
        { kind: 'repo', host: 'github.com', repo: 'acme/api' },
      ]);
      expect(result.unresolved).toEqual(['ghost']);
      expect(result.missing).toEqual(['elsewhere']);
      expect(result.note).toBeNull();
      const empty = tempDir('repos-md-empty-');
      try {
        expect(reposMdSuggestions(empty)).toMatchObject({ repos: [], note: /no REPOS.md/ });
        fs.writeFileSync(path.join(empty, 'REPOS.md'), '# nothing here\n');
        expect(reposMdSuggestions(empty).note).toMatch(/names no repo/);
      } finally {
        fs.rmSync(empty, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(store, { recursive: true, force: true });
    }
  });
});

describe('the store\'s setup as the panel sees it', () => {
  const storeScope = (overrides: Partial<Scope> = {}): Scope => folderScope('f-store', '/store', {
    label: 'store', openspec: { root: '/store', storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 1, cli: null }, ...overrides,
  });
  const target: RepoTarget = { kind: 'repo', host: 'github.com', repo: 'acme/api' };

  it('is nothing to set up for a plain OpenSpec root (the folder is its own code repo)', () => {
    const plain = folderScope('f-plain', '/code/app', { openspec: { root: '/code/app', storeId: null, schema: null, activeChanges: 1, cli: null } });
    expect(workspaceReposOf(plain, [plain], [])).toEqual({ single: true, repos: [], unset: 0 });
  });

  it('says which repos are usable, which are gone, and which are still cloning', () => {
    const dir = tempDir('workspace-repos-');
    try {
      const folder: RepoTarget = { kind: 'folder', path: dir };
      const web = scopeFor(folder, 'web');
      const cloning: Scope = { id: scopeIdOfTarget(target), kind: 'repo', label: 'api', path: '/clones/api', host: 'github.com', repo: 'acme/api', addedAt: '', clone: { state: 'cloning' } };
      const broken: RepoTarget = { kind: 'repo', host: 'github.com', repo: 'acme/gone' };
      const failed: Scope = { ...cloning, id: scopeIdOfTarget(broken), label: 'gone', repo: 'acme/gone', clone: { state: 'failed', error: 'no access' } };
      const result = workspaceReposOf(storeScope(), [web, cloning, failed], [folder, target, broken]);
      expect(result).toMatchObject({ single: false, unset: 2 });
      expect(result.repos.map((row) => [row.name, row.state, row.cloning])).toEqual([
        ['web', 'ready', false], ['api', 'missing', true], ['gone', 'error', false],
      ]);
      expect(result.repos[1]!.note).toMatch(/cloning github\.com\/acme\/api/);
      expect(result.repos[2]!.note).toBe('no access');
      // A repo that is not a howlness scope any more is still listed, with what to do about it.
      const missing = workspaceReposOf(storeScope(), [], [target]);
      expect(missing.repos[0]).toMatchObject({ state: 'missing', scopeId: scopeIdOfTarget(target), repo: 'acme/api' });
      expect(missing.repos[0]!.note).toMatch(/not a howlness repo/);
      // A folder scope that is on the disk now but gone from it: an error, not a silent miss.
      const gone: Scope = { ...scopeFor(folder, 'web'), path: path.join(dir, 'moved-away') };
      expect(workspaceReposOf(storeScope(), [gone], [folder]).repos[0]).toMatchObject({ state: 'error' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('a change\'s repos', { timeout: 60_000 }, () => {
  let store = '';
  let app = '';
  let other = '';
  let worktrees = '';
  let storeScope: Scope;
  let scopes: Scope[];
  let settings: ReturnType<typeof memorySettings>;
  let repos: TargetRepos;

  const ref = async (change = 'harden-auth') => changeRef(store, await changeDetail(store, readSchema(store), change));
  const addScope = (target: RepoTarget): Scope => {
    const found = scopeOfTarget(target, scopes);
    if (found) return found;
    const scope: Scope = target.kind === 'repo'
      ? { id: scopeIdOfTarget(target), kind: 'repo', label: target.repo.split('/')[1]!, path: path.join('/clones', target.repo), host: target.host, repo: target.repo, addedAt: '', clone: { state: 'cloning' } }
      : { id: scopeIdOfTarget(target), kind: 'folder', label: path.basename(target.path), path: target.path, addedAt: '' };
    scopes.push(scope);
    return scope;
  };
  const build = (prFor?: (host: string, repo: string, branch: string) => Promise<PullRequest | null>): TargetRepos => new TargetRepos({
    scopes: () => scopes,
    scope: (id) => scopes.find((scope) => scope.id === id) ?? null,
    addScope,
    worktreePath: (scope, slug) => path.join(worktrees, scope.id, slug),
    ensureCwd: async (scope) => scope.path,
    ...(prFor ? { prFor } : {}),
    settings,
  });
  const pick = (targets: RepoTarget[], change = 'harden-auth') => settings.setChangeRepos(storeScope.id, change, targets);
  const appTarget = (): RepoTarget => ({ kind: 'folder', path: app });
  const otherTarget = (): RepoTarget => ({ kind: 'folder', path: other });

  beforeEach(() => {
    store = copyFixture('tdd-store');
    app = makeRepo(tempDir('fixture-app-'), '2026-01-01T00:00:00Z');
    other = makeRepo(tempDir('other-app-'), '2026-06-01T00:00:00Z');
    worktrees = tempDir('worktrees-');
    storeScope = folderScope('f-store', store, { label: 'store', openspec: { root: store, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null } });
    scopes = [storeScope, scopeFor({ kind: 'folder', path: app }, 'fixture-app')];
    settings = memorySettings();
    repos = build();
  });

  afterEach(() => {
    for (const dir of [store, app, other, worktrees]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('is nothing at all for a store change until its repos are picked, and says so once the proposal exists', async () => {
    fs.writeFileSync(path.join(store, 'openspec/changes/harden-auth/clarify.md'), '- Branch: feat/harden-auth\n');
    const result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    expect(result).toMatchObject({ branch: 'feat/harden-auth', branchSource: 'clarify', single: false, hasProposal: true, missing: 0, warning: NO_REPOS_PICKED });
    expect(result.repos).toEqual([]);
    // No proposal yet: nothing to warn about, and the prompt falls back to its generic wording.
    fs.mkdirSync(path.join(store, 'openspec/changes/fresh-one'));
    fs.writeFileSync(path.join(store, 'openspec/changes/fresh-one/.openspec.yaml'), 'schema: tdd-workflow\n');
    const fresh = await repos.resolve(storeScope, store, await ref('fresh-one'), { prs: false });
    expect(fresh).toMatchObject({ branch: 'feat/fresh-one', branchSource: 'default', single: false, hasProposal: false, warning: null });
    expect(describeTargets(fresh, store)).toBeNull();
  });

  it('is the store itself, with no setup, for a plain OpenSpec root', async () => {
    const plain = folderScope('f-plain', store, { openspec: { root: store, storeId: null, schema: 'tdd-workflow', activeChanges: 2, cli: null } });
    const result = await repos.resolve(plain, store, await ref(), { prs: false });
    expect(result).toMatchObject({ single: true, hasProposal: true, warning: null, missing: 0 });
    expect(result.repos).toEqual([expect.objectContaining({ self: true, source: 'self', dir: store, state: 'ready', worktree: null })]);
    expect(describeTargets(result, store)).toMatch(/^this folder \(/);
    // Picking repos for a plain root would be ignored: the folder is the target.
    expect((await repos.prepare(plain, store, await ref())).results).toEqual([expect.objectContaining({ action: 'skipped', dir: store, note: 'the store itself' })]);
  });

  it('maps the picked targets to scopes, plans a worktree per repo, and names the ones that are not set up', async () => {
    pick([appTarget(), otherTarget(), { kind: 'repo', host: 'github.com', repo: 'acme/ghost' }]);
    const result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    const [first, second, third] = result.repos;
    expect(result.warning).toBeNull();
    expect(first).toMatchObject({ name: 'fixture-app', self: false, source: 'change', state: 'missing', dir: null, worktree: path.join(worktrees, scopeIdOfTarget(appTarget()), 'openspec-harden-auth'), scopeLabel: 'fixture-app' });
    expect(first.target).toEqual(appTarget());
    expect(second).toMatchObject({ state: 'no-scope', suggest: otherTarget() });
    expect(third).toMatchObject({ state: 'no-scope', suggest: { kind: 'repo', host: 'github.com', repo: 'acme/ghost' }, host: 'github.com', repo: 'acme/ghost' });
    expect(result.missing).toBe(1);
    expect(describeTargets(result, store)).toMatch(/fixture-app \(no worktree for this change yet/);
    expect(describeTargets(result, store)).toMatch(/not set up in howlness/);
  });

  it('prepares the worktree on the change\'s branch, and preparing again changes nothing', async () => {
    pick([appTarget()]);
    const first = await repos.prepare(storeScope, store, await ref());
    const dir = path.join(worktrees, scopeIdOfTarget({ kind: 'folder', path: app }), 'openspec-harden-auth');
    expect(first.results).toEqual([{ name: 'fixture-app', action: 'created', dir, note: 'from main' }]);
    expect(first.repos.repos[0]).toMatchObject({ state: 'ready', dir, current: 'feat/harden-auth', changed: 0 });
    expect(first.repos.missing).toBe(0);
    // The user's own checkout stays on its branch.
    expect((await checkoutState(app)).current).toBe('main');
    const again = await repos.prepare(storeScope, store, await ref());
    expect(again.results[0]).toMatchObject({ action: 'already', dir });
    expect(describeTargets(again.repos, store)).toContain(`fixture-app in its worktree for this change, ${dir} (branch feat/harden-auth)`);
  });

  it('uses a checkout that already has the branch instead of adding a worktree', async () => {
    pick([appTarget()]);
    git(app, ['switch', '-q', '-c', 'feat/harden-auth']);
    const result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    expect(result.repos[0]).toMatchObject({ state: 'ready', dir: app, current: 'feat/harden-auth' });
    expect((await ensureBranchWorktree(app, path.join(worktrees, 'x'), 'feat/harden-auth')).action).toBe('already');
    expect(fs.existsSync(path.join(worktrees, 'x'))).toBe(false);
  });

  it('reuses an existing local branch and refuses a bad name', async () => {
    git(app, ['branch', 'feat/existing']);
    const done = await ensureBranchWorktree(app, path.join(worktrees, 'y'), 'feat/existing');
    expect(done).toMatchObject({ action: 'checked-out', from: null });
    await expect(ensureBranchWorktree(app, path.join(worktrees, 'z'), 'bad..name')).rejects.toMatchObject({ status: 400 });
  });

  it('picks repos by saving them, adding the howlness folder or repo they need, and forgets them when the list is empty', async () => {
    const updated = await repos.updateChange(storeScope, store, await ref(), [appTarget(), otherTarget()]);
    expect(updated.repos.map((row) => [row.name, row.state])).toEqual([['fixture-app', 'missing'], [path.basename(other), 'missing']]);
    // Both are howlness folders now, so the next resolve finds them and only the worktree is missing.
    expect(scopes.map((scope) => scope.path)).toContain(path.resolve(other));
    const cleared = await repos.updateChange(storeScope, store, await ref(), []);
    expect(cleared.repos).toEqual([]);
    expect(cleared.warning).toBe(NO_REPOS_PICKED);
    expect(settings.all(storeScope.id).changeRepos).toEqual({});
  });

  it('keeps the store\'s own list, adding the scopes it needs and leaving removed ones alone', () => {
    const list = repos.updateWorkspace(storeScope, [appTarget(), { kind: 'repo', host: 'github.com', repo: 'acme/api' }]);
    expect(list).toMatchObject({ single: false, unset: 1 });
    expect(list.repos.map((row) => [row.name, row.state, row.cloning])).toEqual([['fixture-app', 'ready', false], ['api', 'missing', true]]);
    expect(scopes.some((scope) => scope.kind === 'repo' && scope.repo === 'acme/api')).toBe(true);
    // Removing the repo from the list does not remove the workspace.
    const shorter = repos.updateWorkspace(storeScope, [appTarget()]);
    expect(shorter.repos.map((row) => row.name)).toEqual(['fixture-app']);
    expect(scopes.some((scope) => scope.kind === 'repo' && scope.repo === 'acme/api')).toBe(true);
  });

  it('looks up the pull request of the change\'s branch in the store and in each repo', async () => {
    // A repo scope: its GitHub repo is known before any clone exists, so its pull request can be looked up.
    const repo: RepoTarget = { kind: 'repo', host: 'h.example', repo: 'acme/fixture-app' };
    addScope(repo);
    pick([repo]);
    makeRepo(store, undefined, 'https://h.example/acme/specs.git');
    const asked: string[] = [];
    const withPrs = new TargetRepos({
      scopes: () => scopes,
      scope: (id) => scopes.find((scope) => scope.id === id) ?? null,
      addScope,
      worktreePath: (scope, slug) => path.join(worktrees, scope.id, slug),
      ensureCwd: async (scope) => scope.path,
      prFor: async (host, repo, branch) => {
        asked.push(`${host}/${repo}#${branch}`);
        return { number: repo === 'acme/specs' ? 7 : 9, title: 't', url: `https://${host}/${repo}/pull/1`, draft: false, state: 'OPEN' };
      },
      settings,
    });
    const result = await withPrs.resolve(storeScope, store, await ref());
    expect(result.store).toMatchObject({ host: 'h.example', repo: 'acme/specs', current: 'main', pr: { number: 7 } });
    expect(result.repos[0]!.pr?.number).toBe(9);
    expect(asked.sort()).toEqual(['h.example/acme/fixture-app#feat/harden-auth', 'h.example/acme/specs#feat/harden-auth']);
  });
});

describe('Open PR gating', () => {
  it('needs a git repo with a GitHub remote', () => {
    expect(openPrGate({ git: false, repo: null })).toMatch(/git repo/);
    expect(openPrGate({ git: true, repo: null })).toMatch(/GitHub remote/);
    expect(openPrGate({ git: true, repo: 'acme/specs' })).toBeNull();
  });
});

describe('StageRunner with target repos', { timeout: 60_000 }, () => {
  let store = '';
  let app = '';
  let other = '';
  let worktrees = '';
  let stateDir = '';
  let storeScope: Scope;
  let scopes: Scope[];
  let settings: ReturnType<typeof memorySettings>;
  let sessions: SessionSummary[];
  let created: Array<{ prompt?: string; openspec?: unknown }>;
  let runner: StageRunner;

  const tagged = (id: string, stage: string, endedAt: string): SessionSummary => ({
    id, scopeId: storeScope.id, title: id, kind: 'work', state: 'idle', createdAt: endedAt, updatedAt: endedAt, lastTurnEndedAt: endedAt,
    cwd: store, costUsd: 0, tokens: 0, openspec: { change: 'harden-auth', stage },
  });
  const addScope = (target: RepoTarget): Scope => {
    const found = scopeOfTarget(target, scopes);
    if (found) return found;
    const scope = folderScope(scopeIdOfTarget(target), target.kind === 'folder' ? target.path : path.join('/clones', target.repo), { ...(target.kind === 'folder' ? { label: path.basename(target.path) } : {}) });
    scopes.push(scope);
    return scope;
  };
  const targetRepos = () => new TargetRepos({
    scopes: () => scopes,
    scope: (id) => scopes.find((scope) => scope.id === id) ?? null,
    addScope,
    worktreePath: (scope, slug) => path.join(worktrees, scope.id, slug),
    ensureCwd: async (scope) => scope.path,
    settings,
  });
  const buildRunner = (repos = targetRepos(), skills: Array<{ name: string; origin: string }> = []) => new StageRunner({
    sessions: {
      summaries: () => sessions,
      create: async (input: { prompt?: string; openspec?: { change: string; stage: string | null } | null; title: string }) => {
        created.push(input);
        const summary = { ...tagged(`s${created.length}`, input.openspec?.stage ?? '', '2026-12-01T00:00:00Z'), state: 'running' as const, title: input.title };
        sessions.push(summary);
        return { record: {} as never, summary };
      },
    } as unknown as RunnerDeps['sessions'],
    state: new OpenSpecState({ dir: () => stateDir }),
    settings: { get: () => ({ defaultPresetId: null }) } as unknown as RunnerDeps['settings'],
    skills: () => skills as never,
    repos,
    envFolder: (scopeId, change) => path.join(stateDir, 'env', scopeId, change),
    reviewFolder: (scopeId, change) => path.join(stateDir, 'reviews', scopeId, change),
  });
  const pick = (...targets: RepoTarget[]) => settings.setChangeRepos(storeScope.id, 'harden-auth', targets);

  beforeEach(() => {
    store = copyFixture('tdd-store');
    app = makeRepo(tempDir('fixture-app-'), '2026-01-01T00:00:00Z');
    other = makeRepo(tempDir('other-app-'), '2026-06-01T00:00:00Z');
    worktrees = tempDir('worktrees-');
    stateDir = tempDir('openspec-state-');
    storeScope = folderScope('f-store', store, { label: 'store', openspec: { root: store, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null } });
    scopes = [storeScope, scopeFor({ kind: 'folder', path: app }, 'fixture-app'), scopeFor({ kind: 'folder', path: other }, 'other-app')];
    settings = memorySettings();
    sessions = [];
    created = [];
    runner = buildRunner();
  });

  afterEach(() => {
    for (const dir of [store, app, other, worktrees, stateDir]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('refuses the stages that work on code until the change has a repo, and leaves Propose alone', async () => {
    const detail = await runner.detail(storeScope, store, readSchema(store), 'harden-auth');
    for (const name of ['Apply', 'Code review', 'Code quality']) {
      expect(detail.actions.find((action) => action.name === name)).toMatchObject({ enabled: false, waitText: NO_REPOS_PICKED });
    }
    // Propose and Review work on the store's own files: the repos are what they discover.
    expect(detail.actions.find((action) => action.name === 'Propose')?.waitText).not.toBe(NO_REPOS_PICKED);
    expect(detail.actions.find((action) => action.name === 'Review')?.waitText).not.toBe(NO_REPOS_PICKED);
    await expect(runner.start(storeScope, store, readSchema(store), 'harden-auth', 'Apply'))
      .rejects.toMatchObject({ status: 409, message: `Apply cannot start yet: ${NO_REPOS_PICKED}` });
    // A plain OpenSpec root has its own folder: nothing to pick.
    const plain = folderScope('f-plain', store, { openspec: { root: store, storeId: null, schema: 'tdd-workflow', activeChanges: 2, cli: null } });
    const own = buildRunner(new TargetRepos({
      scopes: () => [plain],
      scope: () => plain,
      addScope,
      worktreePath: (scope, slug) => path.join(worktrees, scope.id, slug),
      ensureCwd: async (scope) => scope.path,
      settings,
    }));
    const first = await own.preview(plain, store, readSchema(store), 'harden-auth', 'Apply');
    expect(first.enabled).toBe(true);
  });

  it('starts Apply with the worktree path and the change\'s branch, preparing the worktree on the way', async () => {
    pick({ kind: 'folder', path: app });
    await runner.start(storeScope, store, readSchema(store), 'harden-auth', 'Apply');
    const dir = path.join(worktrees, scopeIdOfTarget({ kind: 'folder', path: app }), 'openspec-harden-auth');
    expect((await checkoutState(dir)).current).toBe('feat/harden-auth');
    const prompt = created[0]!.prompt!;
    expect(prompt).toContain(`The code is in fixture-app in its worktree for this change, ${dir} (branch feat/harden-auth)`);
    // The store folder is not a git repo here: no "switch" line, no folder branch.
    expect(prompt).not.toMatch(/folder is on/i);
    // Code review does not create worktrees; it is told where they are.
    const preview = await runner.preview(storeScope, store, readSchema(store), 'harden-auth', 'Code review');
    expect(preview.prompt).toContain(dir);
  });

  it('tells a session to switch the store to the change\'s branch before it commits there', async () => {
    makeRepo(store);
    const preview = await runner.preview(storeScope, store, readSchema(store), 'harden-auth', 'Update change');
    expect(preview.prompt).toMatch(/The change's branch is feat\/harden-auth; this folder is on main\. Before you commit here, switch to feat\/harden-auth/);
  });

  it('gates Open PR on a GitHub remote, in the buttons and in the engine', async () => {
    let detail = await runner.detail(storeScope, store, readSchema(store), 'harden-auth');
    expect(detail.actions.find((action) => action.name === 'Open PR')).toMatchObject({ enabled: false, waitText: 'needs the folder to be a git repo' });
    await expect(runner.start(storeScope, store, readSchema(store), 'harden-auth', 'Open PR')).rejects.toMatchObject({ status: 409, message: /Open PR cannot start yet: needs the folder to be a git repo/ });
    // A new runner: the store's remote is cached for a moment.
    makeRepo(store, undefined, 'https://github.com/acme/specs.git');
    const fresh = buildRunner(targetRepos(), [{ name: 'pr-description', origin: 'builtin' }]);
    detail = await fresh.detail(storeScope, store, readSchema(store), 'harden-auth');
    expect(detail.actions.find((action) => action.name === 'Open PR')).toMatchObject({ enabled: true, waitText: null });
    const preview = await fresh.preview(storeScope, store, readSchema(store), 'harden-auth', 'Open PR');
    expect(preview).toMatchObject({ enabled: true, skill: 'pr-description', skillMatchedBy: 'ships with howlness' });
    expect(preview.prompt).toMatch(/on branch feat\/harden-auth\. Check the branch for an open pull request first/);
  });

  it('reads code staleness from every repo the change picked and names the one that changed', async () => {
    pick({ kind: 'folder', path: app }, { kind: 'folder', path: other });
    await runner.start(storeScope, store, readSchema(store), 'harden-auth', 'Apply');
    sessions = [tagged('review', 'Code review', '2026-03-01T00:00:00Z')];
    const report = await runner.checks(storeScope, store, readSchema(store), 'harden-auth');
    expect(report.code.map((place) => place.name)).toEqual(['fixture-app', 'other-app']);
    const review = report.checks.find((check) => check.name === 'Code review')!;
    expect(review.run).toMatchObject({ kind: 'stale', sources: ['other-app'] });
    expect(report.checks.find((check) => check.name === 'Code quality')!.run.kind).toBe('never');
    // A commit in the other worktree after a fresh run makes it stale again, from that repo.
    sessions = [tagged('review', 'Code review', '2026-07-01T00:00:00Z')];
    expect((await runner.checks(storeScope, store, readSchema(store), 'harden-auth')).checks.find((check) => check.name === 'Code review')!.run.kind).toBe('fresh');
    const worktree = path.join(worktrees, scopeIdOfTarget({ kind: 'folder', path: app }), 'openspec-harden-auth');
    fs.writeFileSync(path.join(worktree, 'src', 'index.ts'), 'export const a = 2;\n');
    git(worktree, ['commit', '-q', '-am', 'change'], '2026-08-01T00:00:00Z');
    const later = (await runner.checks(storeScope, store, readSchema(store), 'harden-auth')).checks.find((check) => check.name === 'Code review')!;
    expect(later.run).toMatchObject({ kind: 'stale', sources: ['fixture-app'] });
  });

  it('falls back to the store itself while no picked repo is checked out', async () => {
    makeRepo(store, '2026-01-01T00:00:00Z');
    const report = await runner.checks(storeScope, store, readSchema(store), 'harden-auth');
    expect(report.code.map((place) => place.name)).toEqual(['store']);
  });
});
