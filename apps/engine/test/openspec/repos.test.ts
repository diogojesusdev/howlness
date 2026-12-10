import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Scope, SessionSummary } from '@howlness/protocol';
import {
  checkoutState,
  describeTargets,
  ensureBranchWorktree,
  matchScopes,
  openPrGate,
  originOf,
  parseAffectedLine,
  parseAffectedRepos,
  parseRemote,
  parseReposMd,
  planTargets,
  readBranch,
  readRepoEntries,
  routingRepos,
  TargetRepos,
  validBranchName,
  knownRepoOf,
} from '../../src/features/openspec/repos.js';
import { changeRef, StageRunner, type RunnerDeps } from '../../src/features/openspec/runner.js';
import { changeDetail } from '../../src/features/openspec/changes.js';
import { readSchema } from '../../src/features/openspec/schema.js';
import { OpenSpecState } from '../../src/features/openspec/state.js';
import { tempDir, repoRoot } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

// The temp folders live inside this repository: git must not find howlness's own repo above them.
process.env.GIT_CEILING_DIRECTORIES = path.join(repoRoot, '.test-tmp');

const git = (dir: string, args: string[], date = '2026-01-01T00:00:00Z') => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
  stdio: 'pipe', windowsHide: true, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
}).toString().trim();

/** A git repo with one commit on main (at `date`). */
function makeRepo(dir: string, date = '2026-01-01T00:00:00Z', remote: string | null = null): string {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export const a = 1;\n');
  git(dir, ['init', '-q', '-b', 'main'], date);
  git(dir, ['add', '-A'], date);
  git(dir, ['commit', '-q', '-m', 'start'], date);
  if (remote) git(dir, ['remote', 'add', 'origin', remote]);
  return dir;
}

const folderScope = (id: string, dir: string, extra: Partial<Scope> = {}): Scope => ({ id, kind: 'folder', label: path.basename(dir), path: dir, addedAt: '2026-12-01T00:00:00Z', ...extra });

describe('reading the repos a change names', () => {
  it('reads an "Affected repos" section: bullets, bold labels, URLs, numbered lists; not placeholders', () => {
    const md = [
      '# x', '## Why', '- not-a-repo', '## Affected Repositories',
      '- **Primary**: acme/api — the endpoints', '- `web-ui` (also touches)', '1. https://github.example.com/acme/billing.git for invoices',
      '- acme/api again', '- single repo', '### Notes under it', '- notes-repo', '## Out of scope', '- later-repo',
    ].join('\n');
    expect(parseAffectedRepos(md)).toEqual(['acme/api', 'web-ui', 'github.example.com/acme/billing', 'notes-repo']);
    expect(parseAffectedRepos('## Affected repos\n- fixture-app (single repo)\n')).toEqual(['fixture-app']);
    expect(parseAffectedRepos('# Nothing here')).toEqual([]);
    expect(parseAffectedLine('- Source: X\n- Affected repos: api, web-ui (two repos); billing\n')).toEqual(['api', 'web-ui', 'billing']);
    expect(parseAffectedLine('- Affected repos: fixture-app (single repo)')).toEqual(['fixture-app']);
  });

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

  it('routes a change\'s capabilities through ROUTING.md to the known repo names, primary first', () => {
    const routing = '| Capability | Primary | Also touches |\n|---|---|---|\n| auth | api | web |\n| billing | billing | api |\n- profile: web\n';
    expect(routingRepos(routing, ['auth'], ['api', 'web', 'billing'])).toEqual(['api', 'web']);
    expect(routingRepos(routing, ['billing', 'profile'], ['api', 'web', 'billing'])).toEqual(['billing', 'api', 'web']);
    expect(routingRepos(routing, ['search'], ['api'])).toEqual([]);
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
      expect(knownRepoOf(folderScope('f', dir))).toMatchObject({ host: 'h.example', repo: 'acme/specs' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('mapping names to scopes', () => {
  const repoScope = (id: string, repo: string, host = 'github.com'): Scope => ({ id, kind: 'repo', label: repo.split('/')[1]!, path: `/clones/${repo}`, host, repo, addedAt: '' });

  it('matches by REPOS.md path first, then GitHub repo, then folder name; several hits are not a match', () => {
    const known = [repoScope('r1', 'acme/api'), repoScope('r2', 'other/api'), knownRepoOf(folderScope('f1', path.resolve('/code/web-ui'))).scope, repoScope('r3', 'acme/billing', 'ghe.example')]
      .map((scope) => ({ scope, host: scope.host ?? null, repo: scope.repo ?? null }));
    expect(matchScopes('acme/api', known).map((hit) => hit.scope.id)).toEqual(['r1']);
    expect(matchScopes('api', known).map((hit) => hit.scope.id)).toEqual(['r1', 'r2']);
    expect(matchScopes('ghe.example/acme/billing', known).map((hit) => hit.scope.id)).toEqual(['r3']);
    expect(matchScopes('web-ui', known).map((hit) => hit.scope.id)).toEqual(['f1']);
    expect(matchScopes('anything', known, path.resolve('/code/web-ui')).map((hit) => hit.scope.id)).toEqual(['f1']);
    expect(matchScopes('nope', known)).toEqual([]);
  });
});

describe('target repos of a change', { timeout: 60_000 }, () => {
  let store = '';
  let app = '';
  let other = '';
  let worktrees = '';
  let storeScope: Scope;
  let appScope: Scope;
  let scopes: Scope[];
  let repos: TargetRepos;

  const ref = async (change = 'harden-auth') => changeRef(store, await changeDetail(store, readSchema(store), change));
  const setTargets = (lines: string[]) => {
    const file = path.join(store, 'openspec/changes/harden-auth/proposal.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/## Affected Repositories[\s\S]*$/, `## Affected Repositories\n${lines.map((line) => `- ${line}`).join('\n')}\n`));
  };

  beforeEach(() => {
    store = copyFixture('tdd-store');
    app = makeRepo(tempDir('fixture-app-'), '2026-01-01T00:00:00Z');
    other = makeRepo(tempDir('other-app-'), '2026-06-01T00:00:00Z');
    worktrees = tempDir('worktrees-');
    fs.writeFileSync(path.join(store, 'REPOS.local.md'), `| Name | Local path |\n|---|---|\n| fixture-app | ${app} |\n| other-app | ${other} |\n`);
    storeScope = folderScope('f-store', store, { label: 'store', openspec: { root: store, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null } });
    appScope = folderScope('f-app', app, { label: 'fixture-app' });
    scopes = [storeScope, appScope];
    repos = new TargetRepos({
      scopes: () => scopes,
      worktreePath: (scope, slug) => path.join(worktrees, scope.id, slug),
      ensureCwd: async (scope) => scope.path,
    });
  });

  afterEach(() => {
    for (const dir of [store, app, other, worktrees]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('is the store itself when nothing names a repo (the single-repo case needs no set-up)', async () => {
    setTargets([]);
    fs.writeFileSync(path.join(store, 'REPOS.local.md'), '');
    fs.writeFileSync(path.join(store, 'REPOS.md'), '# Repos\n');
    fs.writeFileSync(path.join(store, 'openspec/changes/harden-auth/clarify.md'), '- Branch: feat/harden-auth\n');
    const result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    expect(result).toMatchObject({ branch: 'feat/harden-auth', branchSource: 'clarify', decided: true, missing: 0 });
    expect(result.repos).toEqual([expect.objectContaining({ self: true, source: 'store', dir: store, state: 'ready', worktree: null })]);
    expect(describeTargets(result, store)).toMatch(/^this folder \(/);
    // A change with no proposal yet is not decided: the prompt keeps its "Affected repos" wording.
    fs.mkdirSync(path.join(store, 'openspec/changes/fresh-one'));
    fs.writeFileSync(path.join(store, 'openspec/changes/fresh-one/.openspec.yaml'), 'schema: tdd-workflow\n');
    const fresh = await repos.resolve(storeScope, store, await ref('fresh-one'), { prs: false });
    expect(fresh).toMatchObject({ branch: 'feat/fresh-one', branchSource: 'default', decided: false });
    expect(describeTargets(fresh, store)).toBeNull();
  });

  it('is the store when the proposal names the store itself', async () => {
    setTargets([`${path.basename(store)} (single repo)`]);
    const result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    expect(result.repos.map((target) => target.self)).toEqual([true]);
  });

  it('maps REPOS.md names to scopes, offers to add the unknown ones, and plans a worktree per repo', async () => {
    setTargets(['fixture-app', 'other-app', 'acme/ghost']);
    const plan = planTargets(storeScope, store, await ref(), scopes);
    expect(plan.targets.map((target) => [target.name, target.known?.scope.id ?? null, target.source])).toEqual([
      ['fixture-app', 'f-app', 'proposal'], ['other-app', null, 'proposal'], ['acme/ghost', null, 'proposal'],
    ]);
    const result = await repos.resolve(storeScope, store, await ref(), { prs: false });
    const [first, second, third] = result.repos;
    expect(first).toMatchObject({ state: 'missing', dir: null, worktree: path.join(worktrees, 'f-app', 'openspec-harden-auth'), scopeLabel: 'fixture-app' });
    expect(second).toMatchObject({ state: 'no-scope', suggest: { kind: 'folder', path: path.resolve(other) } });
    expect(third).toMatchObject({ state: 'no-scope', suggest: null });
    expect(result.missing).toBe(1);
    expect(describeTargets(result, store)).toMatch(/fixture-app \(no worktree for this change yet/);
  });

  it('prepares the worktree on the change\'s branch, and preparing again changes nothing', async () => {
    setTargets(['fixture-app']);
    const first = await repos.prepare(storeScope, store, await ref());
    const dir = path.join(worktrees, 'f-app', 'openspec-harden-auth');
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
    setTargets(['fixture-app']);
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

  it('looks up the pull request of the change\'s branch in the store and in each repo', async () => {
    setTargets(['fixture-app']);
    git(app, ['remote', 'add', 'origin', 'https://h.example/acme/fixture-app.git']);
    makeRepo(store, undefined, 'https://h.example/acme/specs.git');
    const asked: string[] = [];
    const withPrs = new TargetRepos({
      scopes: () => scopes,
      worktreePath: (scope, slug) => path.join(worktrees, scope.id, slug),
      ensureCwd: async (scope) => scope.path,
      prFor: async (host, repo, branch) => {
        asked.push(`${host}/${repo}#${branch}`);
        return { number: repo === 'acme/specs' ? 7 : 9, title: 't', url: `https://${host}/${repo}/pull/1`, draft: false, state: 'OPEN' };
      },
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
  let sessions: SessionSummary[];
  let created: Array<{ prompt?: string; openspec?: unknown }>;
  let runner: StageRunner;

  const tagged = (id: string, stage: string, endedAt: string): SessionSummary => ({
    id, scopeId: storeScope.id, title: id, kind: 'work', state: 'idle', createdAt: endedAt, updatedAt: endedAt, lastTurnEndedAt: endedAt,
    cwd: store, costUsd: 0, tokens: 0, openspec: { change: 'harden-auth', stage },
  });

  beforeEach(() => {
    store = copyFixture('tdd-store');
    app = makeRepo(tempDir('fixture-app-'), '2026-01-01T00:00:00Z');
    other = makeRepo(tempDir('other-app-'), '2026-06-01T00:00:00Z');
    worktrees = tempDir('worktrees-');
    stateDir = tempDir('openspec-state-');
    fs.writeFileSync(path.join(store, 'REPOS.local.md'), `| Name | Local path |\n|---|---|\n| fixture-app | ${app} |\n| other-app | ${other} |\n`);
    storeScope = folderScope('f-store', store, { label: 'store', openspec: { root: store, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null } });
    const scopes = [storeScope, folderScope('f-app', app), folderScope('f-other', other)];
    sessions = [];
    created = [];
    const fake = {
      summaries: () => sessions,
      create: async (input: { prompt?: string; openspec?: { change: string; stage: string | null } | null; title: string }) => {
        created.push(input);
        const summary = { ...tagged(`s${created.length}`, input.openspec?.stage ?? '', '2026-12-01T00:00:00Z'), state: 'running' as const, title: input.title };
        sessions.push(summary);
        return { record: {} as never, summary };
      },
    };
    runner = new StageRunner({
      sessions: fake as unknown as RunnerDeps['sessions'],
      state: new OpenSpecState({ dir: () => stateDir }),
      settings: { get: () => ({ defaultPresetId: null }) } as unknown as RunnerDeps['settings'],
      skills: () => [],
      repos: new TargetRepos({ scopes: () => scopes, worktreePath: (scope, slug) => path.join(worktrees, scope.id, slug), ensureCwd: async (scope) => scope.path }),
      envFolder: (scopeId, change) => path.join(stateDir, 'env', scopeId, change),
      reviewFolder: (scopeId, change) => path.join(stateDir, 'reviews', scopeId, change),
    });
  });

  afterEach(() => {
    for (const dir of [store, app, other, worktrees, stateDir]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('starts Apply with the worktree path and the change\'s branch, preparing the worktree on the way', async () => {
    await runner.start(storeScope, store, readSchema(store), 'harden-auth', 'Apply');
    const dir = path.join(worktrees, 'f-app', 'openspec-harden-auth');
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
    const fresh = new StageRunner({
      sessions: { summaries: () => sessions, create: async () => ({ record: {} as never, summary: tagged('pr', 'Open PR', '2026-12-01T00:00:00Z') }) } as unknown as RunnerDeps['sessions'],
      state: new OpenSpecState({ dir: () => stateDir }),
      settings: { get: () => ({}) } as unknown as RunnerDeps['settings'],
      skills: () => [{ name: 'pr-description', origin: 'builtin' }],
      repos: new TargetRepos({ scopes: () => [storeScope], worktreePath: (scope, slug) => path.join(worktrees, scope.id, slug), ensureCwd: async (scope) => scope.path }),
    });
    detail = await fresh.detail(storeScope, store, readSchema(store), 'harden-auth');
    expect(detail.actions.find((action) => action.name === 'Open PR')).toMatchObject({ enabled: true, waitText: null });
    const preview = await fresh.preview(storeScope, store, readSchema(store), 'harden-auth', 'Open PR');
    expect(preview).toMatchObject({ enabled: true, skill: 'pr-description', skillMatchedBy: 'ships with howlness' });
    expect(preview.prompt).toMatch(/on branch feat\/harden-auth\. Check the branch for an open pull request first/);
  });

  it('reads code staleness from every target repo and names the one that changed', async () => {
    const proposal = path.join(store, 'openspec/changes/harden-auth/proposal.md');
    fs.writeFileSync(proposal, fs.readFileSync(proposal, 'utf8').replace(/## Affected Repositories[\s\S]*$/, '## Affected Repositories\n- fixture-app\n- other-app\n'));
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
    const worktree = path.join(worktrees, 'f-app', 'openspec-harden-auth');
    fs.writeFileSync(path.join(worktree, 'src', 'index.ts'), 'export const a = 2;\n');
    git(worktree, ['commit', '-q', '-am', 'change'], '2026-08-01T00:00:00Z');
    const later = (await runner.checks(storeScope, store, readSchema(store), 'harden-auth')).checks.find((check) => check.name === 'Code review')!;
    expect(later.run).toMatchObject({ kind: 'stale', sources: ['fixture-app'] });
  });

  it('falls back to the store itself while no target repo is checked out', async () => {
    makeRepo(store, '2026-01-01T00:00:00Z');
    const report = await runner.checks(storeScope, store, readSchema(store), 'harden-auth');
    expect(report.code.map((place) => place.name)).toEqual(['store']);
  });
});
