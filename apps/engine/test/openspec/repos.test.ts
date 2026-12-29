import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { DeployMode, DeployWorkflowChoice, PullRequest, RepoTarget, Scope, SessionSummary } from '@howlness/protocol';
import { scopeIdOf } from '../../src/scopes.js';
import {
  checkoutState,
  describeTargets,
  ensureBranchWorktree,
  legacyWorktreeSlug,
  NO_REPOS_PICKED,
  NO_REPOS_WARNING,
  openPrGate,
  originOf,
  parseRemote,
  readBranch,
  repoTarget,
  repoTargetKey,
  sameRepo,
  sanitizeRepoTargets,
  scopeIdOfTarget,
  scopeOfTarget,
  TargetRepos,
  validBranchName,
  worktreeSlug,
} from '../../src/features/openspec/repos.js';
import { changeRef, StageRunner, type RunnerDeps } from '../../src/features/openspec/runner.js';
import { changeDetail } from '../../src/features/openspec/changes.js';
import { readSchema } from '../../src/features/openspec/schema.js';
import { registerRepoRoutes } from '../../src/features/openspec/repo-routes.js';
import { OpenSpecState } from '../../src/features/openspec/state.js';
import { committedRepo } from '../helpers/git-repo.js';
import { removeTempDir, repoRoot, tempDir } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

// The temp folders live inside this repository: git must not find howlness's own repo above them.
process.env.GIT_CEILING_DIRECTORIES = path.join(repoRoot, '.test-tmp');

const git = (dir: string, args: string[], date = '2026-01-01T00:00:00Z') => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
  stdio: 'pipe', windowsHide: true, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
}).toString().trim();

/** Folders the tests made. Tests of this file run at the same time, so they are removed when all are done. */
const made: string[] = [];
const keep = (dir: string): string => { made.push(dir); return dir; };
afterAll(() => { for (const dir of made) removeTempDir(dir); });

/** Gives a list a test shares with its runner new content. */
const refill = <T>(list: T[], next: T[]): void => { list.splice(0, list.length, ...next); };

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
function memorySettings(): RepoSettings & { all: (scopeId: string) => { changeRepos: Record<string, RepoTarget[]> } } {
  const changes = new Map<string, Record<string, RepoTarget[]>>();
  const agents = new Map<string, Record<string, string[]>>();
  // App-wide, like the real settings: one map for every workspace.
  const modes: Record<string, DeployMode> = {};
  const workflows: Record<string, DeployWorkflowChoice> = {};
  const manual = new Map<string, Record<string, Record<string, number>>>();
  const mapOf = (scopeId: string) => {
    const found = changes.get(scopeId);
    if (found) return found;
    const empty: Record<string, RepoTarget[]> = {};
    changes.set(scopeId, empty);
    return empty;
  };
  return {
    changeRepos: (scopeId, change) => mapOf(scopeId)[change] ?? [],
    allChangeRepos: (scopeId) => sanitizeRepoTargets(Object.values(mapOf(scopeId)).flat()),
    agentRepos: (scopeId, change) => agents.get(scopeId)?.[change] ?? [],
    setChangeRepos: (scopeId, change, value, agentKeys = []) => {
      const map = mapOf(scopeId);
      const next = sanitizeRepoTargets(value);
      if (next.length) map[change] = next;
      else delete map[change];
      const own = agents.get(scopeId) ?? {};
      agents.set(scopeId, own);
      own[change] = agentKeys;
    },
    pruneChangeRepos: () => undefined,
    deployModes: () => modes,
    setDeployMode: (target, mode) => {
      const key = repoTargetKey(target);
      if (mode) modes[key] = mode;
      else delete modes[key];
    },
    manualDeploys: (scopeId, change) => manual.get(scopeId)?.[change] ?? {},
    deployWorkflows: () => workflows,
    setDeployWorkflow: (target, choice) => {
      const key = repoTargetKey(target);
      if (choice) workflows[key] = choice;
      else delete workflows[key];
    },
    setManualDeploy: (scopeId, change, target, headAt, deployed) => {
      const all = manual.get(scopeId) ?? {};
      manual.set(scopeId, all);
      const marks = { ...(all[change] ?? {}) };
      const key = repoTargetKey(target);
      if (deployed && headAt) marks[key] = headAt;
      else delete marks[key];
      if (Object.keys(marks).length) all[change] = marks;
      else delete all[change];
    },
    all: (scopeId) => ({ changeRepos: mapOf(scopeId) }),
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

describe('worktree names', () => {
  it('prefixes the change with the repo name, from the repo or the folder', () => {
    expect(worktreeSlug('harden-auth', { repo: 'acme/vehicle-planning-ui', path: '/clones/x/y' })).toBe('vehicle-planning-ui-openspec-harden-auth');
    expect(worktreeSlug('harden-auth', { path: path.join('/work', 'price-aggregator') })).toBe('price-aggregator-openspec-harden-auth');
    expect(worktreeSlug('harden-auth', { path: path.join('/work', 'price-aggregator'), repo: null })).toBe('price-aggregator-openspec-harden-auth');
  });

  it('keeps the name safe for a folder, and falls back to the plain name without a usable repo name', () => {
    expect(worktreeSlug('a b/c', { repo: 'acme/my repo!', path: '/x' })).toBe('my-repo-openspec-a-b-c');
    expect(worktreeSlug('one', { path: path.join('/work', '..odd name..') })).toBe('..odd-name..-openspec-one');
    expect(worktreeSlug('one', { repo: 'acme/***', path: '/x' })).toBe('openspec-one');
    expect(worktreeSlug('one')).toBe('openspec-one');
    expect(legacyWorktreeSlug('a b')).toBe('openspec-a-b');
  });
});

describe.concurrent('a change\'s repos', { timeout: 60_000 }, () => {
  /** One test's own store, repos and settings: nothing here is shared, so the tests can run at the same time. */
  const setup = () => {
    const store = keep(copyFixture('tdd-store'));
    const app = keep(makeRepo(tempDir('fixture-app-'), '2026-01-01T00:00:00Z'));
    const other = keep(makeRepo(tempDir('other-app-'), '2026-06-01T00:00:00Z'));
    const worktrees = keep(tempDir('worktrees-'));
    const storeScope = folderScope('f-store', store, { label: 'store', openspec: { root: store, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null } });
    const scopes: Scope[] = [storeScope, scopeFor({ kind: 'folder', path: app }, 'fixture-app')];
    const settings = memorySettings();
    /** When the workspace was linked to its store, as `openspec` reports it. */
    const linked: { at: number | null } = { at: null };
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
      linkedAt: () => linked.at,
    });
    const pick = (targets: RepoTarget[], change = 'harden-auth') => settings.setChangeRepos(storeScope.id, change, targets);
    const appTarget = (): RepoTarget => ({ kind: 'folder', path: app });
    const otherTarget = (): RepoTarget => ({ kind: 'folder', path: other });
    const repos = build();
    return { store, app, other, worktrees, storeScope, scopes, settings, linked, ref, addScope, build, pick, appTarget, otherTarget, repos };
  };

  it('is nothing at all for a store change until its repos are picked, and says so once the proposal exists', async () => {
    const { store, storeScope, ref, repos } = setup();
    fs.writeFileSync(path.join(store, 'openspec/changes/harden-auth/clarify.md'), '- Branch: feat/harden-auth\n');
    const result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    expect(result).toMatchObject({ branch: 'feat/harden-auth', branchSource: 'clarify', single: false, hasProposal: true, missing: 0, warning: NO_REPOS_WARNING });
    expect(result.repos).toEqual([]);
    // No proposal yet: nothing to warn about, and the prompt falls back to its generic wording.
    fs.mkdirSync(path.join(store, 'openspec/changes/fresh-one'));
    fs.writeFileSync(path.join(store, 'openspec/changes/fresh-one/.openspec.yaml'), 'schema: tdd-workflow\n');
    const fresh = await repos.resolve(storeScope, store, await ref('fresh-one'), { prs: false });
    expect(fresh).toMatchObject({ branch: 'feat/fresh-one', branchSource: 'default', single: false, hasProposal: false, warning: null });
    expect(describeTargets(fresh, store)).toBeNull();
  });

  it('remembers a repo deploy mode for every change of the workspace, and treats an unpicked repo as unchosen', async () => {
    const { store, storeScope, ref, pick, appTarget, otherTarget, repos } = setup();
    const harden = await ref();
    pick([appTarget()]);
    pick([otherTarget()], 'other-change');
    const before = await repos.resolve(storeScope, store, harden, { prs: false });
    expect(before.repos[0]!.deployMode).toBeNull();
    expect(before.repos[0]!.manualDeployPending).toBe(false);
    expect(repos.deployTargets(storeScope, store, 'harden-auth')).toEqual([]);
    const marked = await repos.setDeployMode(storeScope, store, harden, appTarget(), 'push');
    expect(marked.repos[0]!.deployMode).toBe('push');
    expect(repos.deployTargets(storeScope, store, 'harden-auth')).toEqual([appTarget()]);
    // Another change of the workspace that touches the same repo reads the mode too.
    pick([appTarget()], 'second-change');
    const second = await repos.resolve(storeScope, store, { ...harden, name: 'second-change' }, { prs: false });
    expect(second.repos[0]!.deployMode).toBe('push');
    const otherChange = await repos.resolve(storeScope, store, { ...harden, name: 'other-change' }, { prs: false });
    expect(otherChange.repos[0]!.deployMode).toBeNull();
    await expect(repos.setDeployMode(storeScope, store, harden, { kind: 'nope' }, 'push')).rejects.toThrow(/Not a repo target/);
    await expect(repos.setDeployMode(storeScope, store, harden, appTarget(), 'yes')).rejects.toThrow(/push or manual/);
    await expect(repos.setDeployMode(storeScope, store, harden, appTarget(), true)).rejects.toThrow(/push or manual/);
    const manual = await repos.setDeployMode(storeScope, store, harden, appTarget(), 'manual');
    expect(manual.repos[0]!.deployMode).toBe('manual');
    expect(repos.deployTargets(storeScope, store, 'harden-auth')).toEqual([]);
  });

  it('shares a repo deploy mode and remembered workflow with another workspace that targets the same repo', async () => {
    const { store, other, storeScope, scopes, settings, ref, pick, appTarget, repos } = setup();
    const harden = await ref();
    pick([appTarget()]);
    await repos.setDeployMode(storeScope, store, harden, appTarget(), 'manual');
    await repos.setDeployWorkflow(storeScope, store, harden, 'fixture-app', '.github/workflows/deploy.yml', { env: 'prod' });
    // A second workspace (another scope id) whose change targets the same repo reads the same answer.
    const secondScope = folderScope('f-store-two', store, { label: 'store-two', openspec: { root: store, storeId: 'fixture-store-2', schema: 'tdd-workflow', activeChanges: 2, cli: null } });
    scopes.push(secondScope);
    settings.setChangeRepos(secondScope.id, 'harden-auth', [appTarget()]);
    const second = await repos.resolve(secondScope, store, harden, { prs: false });
    expect(second.repos[0]).toMatchObject({
      name: 'fixture-app',
      deployMode: 'manual',
      deployWorkflow: { workflow: '.github/workflows/deploy.yml', inputs: { env: 'prod' } },
    });
    // Switching the mode in one workspace changes it for the other one too.
    await repos.setDeployMode(secondScope, store, harden, appTarget(), 'push');
    expect((await repos.resolve(storeScope, store, harden, { prs: false })).repos[0]!.deployMode).toBe('push');
    expect(repos.deployTargets(storeScope, store, 'harden-auth')).toEqual([appTarget()]);
  });

  it('marks a repo in manual mode deployed for its pushed head, clears it, refuses no head and refuses an unpicked or push repo', async () => {
    const { store, app, storeScope, scopes, linked, ref, pick, appTarget, repos } = setup();
    const harden = await ref();
    git(app, ['checkout', '-b', 'feat/harden-auth']);
    git(app, ['commit', '--allow-empty', '-m', 'pushed work'], '2026-02-01T00:00:00Z');
    pick([appTarget()]);
    const before = await repos.resolve(storeScope, store, harden, { prs: false });
    const headAt = before.repos[0]!.headAt;
    expect(headAt).toBe(Date.parse('2026-02-01T00:00:00Z'));
    linked.at = headAt! - 60_000;
    // Unchosen: neutral, no pending manual deploy and nothing to mark.
    expect(before.repos[0]).toMatchObject({ deployMode: null, manualDeployPending: false });
    await expect(repos.setManualDeploy(storeScope, store, harden, appTarget(), true)).rejects.toThrow(/no deploy mode/);
    await repos.setDeployMode(storeScope, store, harden, appTarget(), 'manual');
    expect((await repos.resolve(storeScope, store, harden, { prs: false })).repos[0]!.manualDeployPending).toBe(true);
    const marked = await repos.setManualDeploy(storeScope, store, harden, appTarget(), true);
    expect(marked.repos[0]).toMatchObject({ manualDeployedAt: headAt, manualDeployPending: false });
    expect(repos.manualDeploys(storeScope, 'harden-auth')).toEqual({ [repoTargetKey(appTarget())]: headAt });
    const cleared = await repos.setManualDeploy(storeScope, store, harden, appTarget(), false);
    expect(cleared.repos[0]!.manualDeployedAt).toBeNull();
    expect(cleared.repos[0]!.manualDeployPending).toBe(true);
    expect(repos.manualDeploys(storeScope, 'harden-auth')).toEqual({});
    // A repo set to deploy on push keeps the re-link path and cannot be marked manual.
    await repos.setDeployMode(storeScope, store, harden, appTarget(), 'push');
    await expect(repos.setManualDeploy(storeScope, store, harden, appTarget(), true)).rejects.toThrow(/deploys on push/);
    expect((await repos.resolve(storeScope, store, harden, { prs: false })).repos[0]!.manualDeployPending).toBe(false);
    await repos.setDeployMode(storeScope, store, harden, appTarget(), 'manual');
    // A repo with no branch head (nothing pushed) is refused.
    const empty = tempDir('empty-target-');
    try {
      const emptyScope = folderScope('f-empty', empty, { label: 'empty' });
      scopes.push(emptyScope);
      pick([{ kind: 'folder', path: empty }]);
      await repos.setDeployMode(storeScope, store, harden, { kind: 'folder', path: empty }, 'manual');
      await expect(repos.setManualDeploy(storeScope, store, harden, { kind: 'folder', path: empty }, true)).rejects.toThrow(/no pushed commit/);
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
    await expect(repos.setManualDeploy(storeScope, store, harden, { kind: 'nope' }, true)).rejects.toThrow(/Not a repo target/);
    await expect(repos.setManualDeploy(storeScope, store, harden, appTarget(), 'yes')).rejects.toThrow(/true or false/);
  });

  it('exposes the deployed mark through the repo route: mark, unmark, and refuse a branch with no head', async () => {
    const { store, app, storeScope, scopes, ref, pick, appTarget, repos } = setup();
    const harden = await ref();
    git(app, ['checkout', '-b', 'feat/harden-auth']);
    git(app, ['commit', '--allow-empty', '-m', 'pushed work'], '2026-02-01T00:00:00Z');
    pick([appTarget()]);
    const handlers = new Map<string, (request: { params: Record<string, string>; body: unknown }) => Promise<unknown>>();
    const server = new Proxy({}, {
      get: (_target, method: string) => (route: string, handler: never) => {
        handlers.set(`${method} ${route}`, handler);
        return server;
      },
    });
    registerRepoRoutes(server as never, {
      scopes: { get: (id: string) => (id === storeScope.id ? storeScope : null) } as never,
      detector: { rootOf: () => store, changeRoot: () => store } as never,
      repos,
      notify: () => undefined,
    });
    const route = handlers.get('put /api/scopes/:id/openspec/changes/:change/repos/deployed')!;
    const call = (body: unknown) => route({ params: { id: storeScope.id, change: 'harden-auth' }, body }) as Promise<{ repos: Array<{ manualDeployedAt?: number | null }> }>;
    await expect(call({ target: appTarget(), deployed: true })).rejects.toMatchObject({ status: 409 });
    await repos.setDeployMode(storeScope, store, harden, appTarget(), 'manual');
    const marked = await call({ target: appTarget(), deployed: true });
    expect(marked.repos[0]!.manualDeployedAt).toBe(Date.parse('2026-02-01T00:00:00Z'));
    const unmarked = await call({ target: appTarget(), deployed: false });
    expect(unmarked.repos[0]!.manualDeployedAt).toBeNull();
    const empty = tempDir('empty-route-target-');
    try {
      scopes.push(folderScope('f-empty-route', empty, { label: 'empty' }));
      pick([{ kind: 'folder', path: empty }]);
      await expect(call({ target: { kind: 'folder', path: empty }, deployed: true })).rejects.toMatchObject({ status: 409 });
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it('reads the host and repo of a folder checkout from its origin without PRs, so a GHE repo passes the deploy route', async () => {
    const { store, storeScope, scopes, ref, pick, repos } = setup();
    const aggregator = makeRepo(tempDir('ghe-app-'), '2026-01-01T00:00:00Z', 'https://github.example.com/org/aggregator.git');
    try {
      git(aggregator, ['checkout', '-b', 'feat/harden-auth']);
      const target: RepoTarget = { kind: 'folder', path: aggregator };
      scopes.push(folderScope(scopeIdOfTarget(target), aggregator, { label: 'aggregator' }));
      pick([target]);
      // With PRs skipped the row still knows the GHE host and repo (it used to stay null, and deploy refused with 409).
      const resolved = await repos.resolve(storeScope, store, await ref(), { prs: false });
      expect(resolved.repos[0]).toMatchObject({ name: 'aggregator', host: 'github.example.com', repo: 'org/aggregator', dir: aggregator, pr: null });
      const handlers = new Map<string, (request: { params: Record<string, string>; url: URL }) => Promise<unknown>>();
      const server = new Proxy({}, {
        get: (_target, method: string) => (route: string, handler: never) => {
          handlers.set(`${method} ${route}`, handler);
          return server;
        },
      });
      let asked: string | null = null;
      const workflows = [{ id: 5, name: 'Deploy', path: '.github/workflows/deploy.yml', inputs: [] }];
      registerRepoRoutes(server as never, {
        scopes: { get: (id: string) => (id === storeScope.id ? storeScope : null) } as never,
        detector: { rootOf: () => store, changeRoot: () => store } as never,
        repos,
        notify: () => undefined,
        workflows: async (host, repo, ref) => {
          asked = `${host}/${repo}@${ref}`;
          return workflows;
        },
      });
      const route = handlers.get('get /api/scopes/:id/openspec/changes/:change/repos/workflows')!;
      const answer = await route({ params: { id: storeScope.id, change: 'harden-auth' }, url: new URL('http://localhost/?name=aggregator') });
      // The workflows are read for the change's branch: the one the dispatch will run on.
      expect(asked).toBe('github.example.com/org/aggregator@feat/harden-auth');
      expect(answer).toEqual({ workflows, reason: null });
    } finally {
      fs.rmSync(aggregator, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  it('reads the workflows and their inputs from the change\'s local checkout when there is one, without gh', async () => {
    const { store, storeScope, scopes, pick, repos } = setup();
    const local = tempDir('local-workflow-repo-');
    try {
      makeRepo(local, '2026-01-01T00:00:00Z', 'https://github.example.com/org/aggregator.git');
      fs.mkdirSync(path.join(local, '.github/workflows'), { recursive: true });
      fs.writeFileSync(path.join(local, '.github/workflows/deploy.yml'), [
        'name: Deploy',
        'on:',
        '  workflow_dispatch:',
        '    inputs:',
        '      env:',
        '        type: string',
        '        required: true',
        '',
      ].join('\n'));
      fs.writeFileSync(path.join(local, '.github/workflows/checks.yml'), 'name: Checks\non: [push]\n');
      git(local, ['checkout', '-b', 'feat/harden-auth']);
      git(local, ['add', '-A']);
      git(local, ['commit', '-m', 'workflows']);
      const target: RepoTarget = { kind: 'folder', path: local };
      scopes.push(folderScope(scopeIdOfTarget(target), local, { label: 'aggregator-local' }));
      pick([target]);
      const handlers = new Map<string, (request: { params: Record<string, string>; url: URL }) => Promise<unknown>>();
      const server = new Proxy({}, {
        get: (_target, method: string) => (route: string, handler: never) => {
          handlers.set(`${method} ${route}`, handler);
          return server;
        },
      });
      let asked = false;
      registerRepoRoutes(server as never, {
        scopes: { get: (id: string) => (id === storeScope.id ? storeScope : null) } as never,
        detector: { rootOf: () => store, changeRoot: () => store } as never,
        repos,
        notify: () => undefined,
        workflows: async () => {
          asked = true;
          return [];
        },
      });
      const route = handlers.get('get /api/scopes/:id/openspec/changes/:change/repos/workflows')!;
      const answer = await route({ params: { id: storeScope.id, change: 'harden-auth' }, url: new URL('http://localhost/?name=aggregator-local') });
      expect(answer).toEqual({
        workflows: [{ id: 0, name: 'Deploy', path: '.github/workflows/deploy.yml', inputs: [
          { name: 'env', type: 'string', required: true, default: null, options: [], description: null },
        ] }],
        reason: null,
      });
      expect(asked).toBe(false);
    } finally {
      fs.rmSync(local, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  it('is the store itself, with no setup, for a plain OpenSpec root', async () => {
    const { store, ref, repos } = setup();
    const plain = folderScope('f-plain', store, { openspec: { root: store, storeId: null, schema: 'tdd-workflow', activeChanges: 2, cli: null } });
    const result = await repos.resolve(plain, store, await ref(), { prs: false });
    expect(result).toMatchObject({ single: true, hasProposal: true, warning: null, missing: 0 });
    expect(result.repos).toEqual([expect.objectContaining({ self: true, source: 'self', dir: store, state: 'ready', worktree: null })]);
    expect(describeTargets(result, store)).toMatch(/^this folder \(/);
    // Picking repos for a plain root would be ignored: the folder is the target.
    expect((await repos.prepare(plain, store, await ref())).results).toEqual([expect.objectContaining({ action: 'skipped', dir: store, note: 'the store itself' })]);
  });

  it('maps the picked targets to scopes, plans a worktree per repo, and names the ones that are not set up', async () => {
    const { store, app, worktrees, storeScope, ref, pick, appTarget, otherTarget, repos } = setup();
    pick([appTarget(), otherTarget(), { kind: 'repo', host: 'github.com', repo: 'acme/ghost' }]);
    const result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    const [first, second, third] = result.repos;
    expect(result.warning).toBeNull();
    expect(first).toMatchObject({ name: 'fixture-app', self: false, source: 'change', state: 'missing', dir: null, worktree: path.join(worktrees, scopeIdOfTarget(appTarget()), `${path.basename(app)}-openspec-harden-auth`), scopeLabel: 'fixture-app' });
    expect(first.target).toEqual(appTarget());
    // The missing row carries what Prepare will do, one action per line.
    expect(first.prepareSteps).toEqual([
      `Create the worktree ${path.join(worktrees, scopeIdOfTarget(appTarget()), `${path.basename(app)}-openspec-harden-auth`)}`,
      'Check out a new branch feat/harden-auth from main',
    ]);
    // A folder that exists is adopted as a background scope, so it needs no workspace.
    expect(second.state).not.toBe('no-scope');
    expect(third).toMatchObject({ host: 'github.com', repo: 'acme/ghost' });
    expect(third.state).not.toBe('no-scope');
    expect(result.missing).toBeGreaterThanOrEqual(1);
    expect(describeTargets(result, store)).toMatch(/fixture-app \(no worktree for this change yet/);
  });

  it('prepares the worktree on the change\'s branch, and preparing again changes nothing', async () => {
    const { store, app, worktrees, storeScope, ref, pick, appTarget, repos } = setup();
    pick([appTarget()]);
    const first = await repos.prepare(storeScope, store, await ref());
    const dir = path.join(worktrees, scopeIdOfTarget({ kind: 'folder', path: app }), `${path.basename(app)}-openspec-harden-auth`);
    expect(first.results).toEqual([{ name: 'fixture-app', action: 'created', dir, note: 'from main' }]);
    expect(first.repos.repos[0]).toMatchObject({ state: 'ready', dir, current: 'feat/harden-auth', changed: 0 });
    expect(first.repos.missing).toBe(0);
    // The user's own checkout stays on its branch.
    expect((await checkoutState(app)).current).toBe('main');
    const again = await repos.prepare(storeScope, store, await ref());
    expect(again.results[0]).toMatchObject({ action: 'already', dir });
    expect(describeTargets(again.repos, store)).toContain(`fixture-app in its worktree for this change, ${dir} (branch feat/harden-auth)`);
  });

  it('keeps using a worktree made under the old openspec-<change> name, and creates new ones with the repo name', async () => {
    const { store, app, worktrees, storeScope, ref, pick, appTarget, repos } = setup();
    pick([appTarget()]);
    const id = scopeIdOfTarget(appTarget());
    const legacy = path.join(worktrees, id, 'openspec-harden-auth');
    const fresh = path.join(worktrees, id, `${path.basename(app)}-openspec-harden-auth`);
    await ensureBranchWorktree(app, legacy, 'feat/harden-auth');
    expect(repos.worktrees(storeScope.id, 'harden-auth')).toEqual([legacy]);
    const resolved = await repos.resolve(storeScope, store, await ref(), { prs: false });
    expect(resolved.repos[0]).toMatchObject({ state: 'ready', dir: legacy, worktree: fresh, current: 'feat/harden-auth' });
    const prepared = await repos.prepare(storeScope, store, await ref());
    expect(prepared.results[0]).toMatchObject({ action: 'already', dir: legacy });
    expect(fs.existsSync(fresh)).toBe(false);

    // Once the old worktree is gone, a new one gets the new name.
    git(app, ['worktree', 'remove', legacy]);
    expect((await repos.prepare(storeScope, store, await ref())).results[0]).toMatchObject({ action: 'checked-out', dir: fresh });
    expect(repos.worktrees(storeScope.id, 'harden-auth')).toEqual([fresh]);
  });

  it('lists the branch, origin and clone actions Prepare takes for a missing worktree', async () => {
    const { store, app, worktrees, storeScope, scopes, ref, pick, appTarget, repos } = setup();

    // A local branch that already exists is checked out as it is (no origin line: the folder has no remote).
    git(app, ['branch', 'feat/harden-auth']);
    pick([appTarget()]);
    const worktree = path.join(worktrees, scopeIdOfTarget(appTarget()), `${path.basename(app)}-openspec-harden-auth`);
    expect((await repos.resolve(storeScope, store, await ref(), { prs: false })).repos[0]!.prepareSteps).toEqual([
      `Create the worktree ${worktree}`,
      'Check out the existing local branch feat/harden-auth',
    ]);
    git(app, ['branch', '-D', 'feat/harden-auth']);

    // An origin branch is tracked after fetching; a missing remote branch becomes a new branch from the default.
    git(app, ['remote', 'add', 'origin', 'https://h.example/acme/fixture-app.git']);
    git(app, ['update-ref', 'refs/remotes/origin/feat/harden-auth', 'HEAD']);
    expect((await repos.resolve(storeScope, store, await ref(), { prs: false })).repos[0]!.prepareSteps).toEqual([
      'Fetch origin',
      `Create the worktree ${worktree}`,
      'Check out feat/harden-auth tracking origin/feat/harden-auth',
    ]);

    // A repo scope whose app clone is missing clones first, then uses the generic branch rule.
    const remote: RepoTarget = { kind: 'repo', host: 'github.com', repo: 'acme/widgets' };
    pick([remote]);
    const resolved = await repos.resolve(storeScope, store, await ref(), { prs: false });
    const scope = scopes.find((item) => item.id === scopeIdOfTarget(remote))!;
    expect(resolved.repos[0]!.prepareSteps).toEqual([
      `Clone ${scope.host}/${scope.repo} into ${scope.path}`,
      `Create the worktree ${path.join(worktrees, scope.id, 'widgets-openspec-harden-auth')}`,
      'Check out branch feat/harden-auth: track origin/feat/harden-auth if it exists, else a new branch from the default branch',
    ]);
  });

  it('prepares only the named repo, and prepares every missing repo when no name is given', async () => {
    const { store, other, storeScope, ref, pick, appTarget, otherTarget, repos } = setup();
    pick([appTarget(), otherTarget()]);
    const otherName = path.basename(other);
    const partial = await repos.prepare(storeScope, store, await ref(), 'fixture-app');
    expect(partial.results.map((item) => item.name)).toEqual(['fixture-app']);
    expect(partial.repos.repos.find((item) => item.name === 'fixture-app')).toMatchObject({ state: 'ready' });
    expect(partial.repos.repos.find((item) => item.name === otherName)).toMatchObject({ state: 'missing', dir: null });
    await expect(repos.prepare(storeScope, store, await ref(), 'ghost')).rejects.toMatchObject({ status: 404 });

    const all = await repos.prepare(storeScope, store, await ref());
    expect(all.results.map((item) => item.name).sort()).toEqual(['fixture-app', otherName].sort());
    expect(all.repos.missing).toBe(0);
  });

  it('uses a checkout that already has the branch instead of adding a worktree', async () => {
    const { store, app, worktrees, storeScope, ref, pick, appTarget, repos } = setup();
    pick([appTarget()]);
    git(app, ['switch', '-q', '-c', 'feat/harden-auth']);
    const result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    expect(result.repos[0]).toMatchObject({ state: 'ready', dir: app, current: 'feat/harden-auth' });
    expect((await ensureBranchWorktree(app, path.join(worktrees, 'x'), 'feat/harden-auth')).action).toBe('already');
    expect(fs.existsSync(path.join(worktrees, 'x'))).toBe(false);
  });

  it('reuses an existing local branch and refuses a bad name', async () => {
    const { app, worktrees } = setup();
    git(app, ['branch', 'feat/existing']);
    const done = await ensureBranchWorktree(app, path.join(worktrees, 'y'), 'feat/existing');
    expect(done).toMatchObject({ action: 'checked-out', from: null });
    await expect(ensureBranchWorktree(app, path.join(worktrees, 'z'), 'bad..name')).rejects.toMatchObject({ status: 400 });
  });

  it('picks repos by saving them, adding the howlness folder or repo they need, and forgets them when the list is empty', async () => {
    const { store, other, storeScope, scopes, settings, ref, appTarget, otherTarget, repos } = setup();
    const updated = await repos.updateChange(storeScope, store, await ref(), [appTarget(), otherTarget()]);
    expect(updated.repos.map((row) => [row.name, row.state])).toEqual([['fixture-app', 'missing'], [path.basename(other), 'missing']]);
    // Both are howlness folders now, so the next resolve finds them and only the worktree is missing.
    expect(scopes.map((scope) => scope.path)).toContain(path.resolve(other));
    const cleared = await repos.updateChange(storeScope, store, await ref(), []);
    expect(cleared.repos).toEqual([]);
    expect(cleared.warning).toBe(NO_REPOS_WARNING);
    expect(settings.all(storeScope.id).changeRepos).toEqual({});
  });

  it('marks what an agent added, keeps the user\'s picks through an agent\'s change, and lists where cited files may be', async () => {
    const { store, app, other, storeScope, ref, pick, appTarget, otherTarget, repos } = setup();
    await repos.updateChange(storeScope, store, await ref(), [appTarget()]);
    let result = await repos.updateChange(storeScope, store, await ref(), [otherTarget()], 'agent');
    expect(result.repos.map((row) => [row.name, !!row.agent])).toEqual([['fixture-app', false], [path.basename(other), true]]);
    // The agent drops what it added; the user's pick stays.
    result = await repos.updateChange(storeScope, store, await ref(), [], 'agent');
    expect(result.repos.map((row) => row.name)).toEqual(['fixture-app']);
    // The user's own change adopts nothing as an agent's.
    result = await repos.updateChange(storeScope, store, await ref(), [appTarget(), otherTarget()]);
    expect(result.repos.map((row) => !!row.agent)).toEqual([false, false]);
    expect(repos.pickedRoots(storeScope).map((root) => root.dir).sort()).toEqual([path.resolve(app), path.resolve(other)].sort());
  });

  it('treats a folder and the owner/name it is a clone of as one repo: in a saved list, a user\'s edit and an agent\'s', async () => {
    const { store, app, other, storeScope, scopes, settings, ref, pick, appTarget, otherTarget, repos } = setup();
    // The app's clone of a repo scope, picked once as that folder (by the user) and once as host/owner/name (by an agent).
    const remote: RepoTarget = { kind: 'repo', host: 'h.example', repo: 'acme/fixture-app' };
    scopes.push({ ...scopeFor(remote, 'fixture-app'), path: app });
    expect(sameRepo(appTarget(), remote, scopes)).toBe(true);
    expect(sameRepo(otherTarget(), remote, scopes)).toBe(false);
    settings.setChangeRepos(storeScope.id, 'harden-auth', [appTarget(), otherTarget(), remote], [repoTargetKey(remote)]);
    expect(repos.selected(storeScope, 'harden-auth')).toEqual([appTarget(), otherTarget()]);
    let result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    expect(result.repos.map((row) => [row.name, !!row.agent])).toEqual([['fixture-app', false], [path.basename(other), false]]);

    // An agent naming it again in the other form adds nothing; the user's own pick stays theirs.
    result = await repos.updateChange(storeScope, store, await ref(), [remote], 'agent');
    expect(result.repos.map((row) => [row.name, !!row.agent])).toEqual([[path.basename(other), false], ['fixture-app', false]]);
    expect(settings.changeRepos(storeScope.id, 'harden-auth')).toEqual([otherTarget(), appTarget()]);
    // The user's edit saves one entry per repo, in the form they picked it first.
    await repos.updateChange(storeScope, store, await ref(), [remote, appTarget(), otherTarget()]);
    expect(settings.changeRepos(storeScope.id, 'harden-auth')).toEqual([appTarget(), otherTarget()]);
  });

  it('knows a folder by its origin and a worktree by the checkout it was cut from', async () => {
    const { store, app, other, worktrees, storeScope, settings, ref, appTarget, otherTarget, repos } = setup();
    git(other, ['remote', 'add', 'origin', 'https://h.example/Acme/Other.git']);
    const remote: RepoTarget = { kind: 'repo', host: 'h.example', repo: 'acme/other' };
    await repos.updateChange(storeScope, store, await ref(), [remote]);
    // An agent that edited the user's own clone of it does not add the folder beside it.
    let result = await repos.updateChange(storeScope, store, await ref(), [otherTarget()], 'agent');
    expect(settings.changeRepos(storeScope.id, 'harden-auth')).toEqual([remote]);
    expect(result.repos.map((row) => !!row.agent)).toEqual([false]);

    const worktree = path.join(worktrees, 'app-wt');
    git(app, ['worktree', 'add', '-q', '-b', 'feat/x', worktree]);
    result = await repos.updateChange(storeScope, store, await ref(), [{ kind: 'folder', path: worktree }, appTarget()]);
    expect(settings.changeRepos(storeScope.id, 'harden-auth')).toEqual([{ kind: 'folder', path: app }]);
    expect(result.repos.map((row) => row.name)).toEqual(['fixture-app']);
  });

  it('shows a pick of the store\'s own repo as the store\'s row, once', async () => {
    const { store, storeScope, ref, pick, appTarget, repos } = setup();
    makeRepo(store, undefined, 'https://h.example/acme/specs.git');
    const specs: RepoTarget = { kind: 'repo', host: 'h.example', repo: 'acme/specs' };
    pick([specs, { kind: 'folder', path: store }, appTarget()]);
    const result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    expect(result.repos.map((row) => [row.name, row.self])).toEqual([['store', true], ['fixture-app', false]]);
  });

  it('looks up the pull request of the change\'s branch in the store and in each repo', async () => {
    const { store, worktrees, storeScope, scopes, settings, ref, addScope, pick } = setup();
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

describe.concurrent('StageRunner with target repos', { timeout: 60_000 }, () => {
  /** One test's own store, repos and settings: nothing here is shared, so the tests can run at the same time. */
  const setup = () => {
    const store = keep(copyFixture('tdd-store'));
    const app = keep(makeRepo(tempDir('fixture-app-'), '2026-01-01T00:00:00Z'));
    const other = keep(makeRepo(tempDir('other-app-'), '2026-06-01T00:00:00Z'));
    const worktrees = keep(tempDir('worktrees-'));
    const stateDir = keep(tempDir('openspec-state-'));
    const storeScope = folderScope('f-store', store, { label: 'store', openspec: { root: store, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null } });
    const scopes: Scope[] = [storeScope, scopeFor({ kind: 'folder', path: app }, 'fixture-app'), scopeFor({ kind: 'folder', path: other }, 'other-app')];
    const settings = memorySettings();
    const sessions: SessionSummary[] = [];
    const created: Array<{ prompt?: string; openspec?: unknown }> = [];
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
    const runner = buildRunner();
    return { store, app, other, worktrees, stateDir, storeScope, scopes, settings, sessions, created, tagged, addScope, targetRepos, buildRunner, pick, runner };
  };

  it('refuses the stages that work on code until the change has a repo, and leaves Propose alone', async () => {
    const { store, worktrees, storeScope, settings, addScope, buildRunner, pick, runner } = setup();
    const detail = await runner.detail(storeScope, store, readSchema(store), 'harden-auth');
    for (const name of ['Apply', 'Code review', 'Code quality']) {
      expect(detail.actions.find((action) => action.name === name)).toMatchObject({ enabled: false, waitText: NO_REPOS_PICKED });
    }
    // Propose and Review work on the store's own files: the repos are what they discover.
    expect(detail.actions.find((action) => action.name === 'Propose')?.waitText).not.toBe(NO_REPOS_PICKED);
    expect(detail.actions.find((action) => action.name === 'Review')?.waitText).not.toBe(NO_REPOS_PICKED);
    await expect(runner.start(storeScope, store, readSchema(store), 'harden-auth', 'Apply'))
      .rejects.toMatchObject({ status: 409, message: `Apply cannot start yet: ${NO_REPOS_PICKED}` });
    // The Checks strip greys out the same code checks, with the same reason, instead of offering a run it would refuse.
    const report = await runner.checks(storeScope, store, readSchema(store), 'harden-auth');
    expect(report.checks.find((check) => check.name === 'Code review')).toMatchObject({ enabled: false, waitText: NO_REPOS_PICKED });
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
    const { store, app, worktrees, storeScope, created, pick, runner } = setup();
    pick({ kind: 'folder', path: app });
    await runner.start(storeScope, store, readSchema(store), 'harden-auth', 'Apply');
    const dir = path.join(worktrees, scopeIdOfTarget({ kind: 'folder', path: app }), `${path.basename(app)}-openspec-harden-auth`);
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
    const { store, storeScope, runner } = setup();
    makeRepo(store);
    const preview = await runner.preview(storeScope, store, readSchema(store), 'harden-auth', 'Update change');
    expect(preview.prompt).toMatch(/The change's branch is feat\/harden-auth; this folder is on main\. Before you commit here, switch to feat\/harden-auth/);
  });

  it('gates Open PR on a GitHub remote, in the buttons and in the engine', async () => {
    const { store, storeScope, targetRepos, buildRunner, runner } = setup();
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
    expect(preview.prompt).toMatch(/from branch feat\/harden-auth[\s\S]*check for an open PR on the branch first/);
  });

  it('reads code staleness from every repo the change picked and names the one that changed', async () => {
    const { store, app, other, worktrees, storeScope, sessions, tagged, pick, runner } = setup();
    pick({ kind: 'folder', path: app }, { kind: 'folder', path: other });
    await runner.start(storeScope, store, readSchema(store), 'harden-auth', 'Apply');
    refill(sessions, [tagged('review', 'Code review', '2026-03-01T00:00:00Z')]);
    const report = await runner.checks(storeScope, store, readSchema(store), 'harden-auth');
    expect(report.code.map((place) => place.name)).toEqual(['fixture-app', 'other-app']);
    const review = report.checks.find((check) => check.name === 'Code review')!;
    expect(review.run).toMatchObject({ kind: 'stale', sources: ['other-app'] });
    // A commit in the other worktree after a fresh run makes it stale again, from that repo.
    refill(sessions, [tagged('review', 'Code review', '2026-07-01T00:00:00Z')]);
    expect((await runner.checks(storeScope, store, readSchema(store), 'harden-auth')).checks.find((check) => check.name === 'Code review')!.run.kind).toBe('fresh');
    const worktree = path.join(worktrees, scopeIdOfTarget({ kind: 'folder', path: app }), `${path.basename(app)}-openspec-harden-auth`);
    fs.writeFileSync(path.join(worktree, 'src', 'index.ts'), 'export const a = 2;\n');
    git(worktree, ['commit', '-q', '-am', 'change'], '2026-08-01T00:00:00Z');
    const later = (await runner.checks(storeScope, store, readSchema(store), 'harden-auth')).checks.find((check) => check.name === 'Code review')!;
    expect(later.run).toMatchObject({ kind: 'stale', sources: ['fixture-app'] });
  });

  it('falls back to the store itself while no picked repo is checked out', async () => {
    const { store, storeScope, runner } = setup();
    makeRepo(store, '2026-01-01T00:00:00Z');
    const report = await runner.checks(storeScope, store, readSchema(store), 'harden-auth');
    expect(report.code.map((place) => place.name)).toEqual(['store']);
  });
});
