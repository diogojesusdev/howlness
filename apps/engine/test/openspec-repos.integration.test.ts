import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChangeDetail, ChangeGitColumn, ChangeRepos, OpenSpecOverview, OpenSpecPrs, PrepareReposResult, RepoCandidates, Scope, SessionSummary } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';
import { removeTempDir, repoRoot, tempDir } from './helpers/tmp.js';
import { copyFixture } from './openspec/fixtures.js';

/**
 * Code repos on a booted engine (OpenSpec Phase 4.1-4.3, made explicit on 14
 * December 2026): each change picks its own repos through the route (there is no
 * workspace list), Prepare makes the change's worktree on the branch
 * clarify.md records, Apply hears where it is, and the PR chips come from a
 * fake gh. Auto-detection from proposal.md only suggests picks on request.
 */
let harness: Harness;
let store = '';
let app = '';
let storeScope: Scope;
let appScope: Scope;
const ceiling = process.env.GIT_CEILING_DIRECTORIES;
const ghStub = process.env.HOWLNESS_GH_STUB;

const git = (dir: string, args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe', windowsHide: true }).toString().trim();

function makeRepo(dir: string, remote: string | null): void {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export const a = 1;\n');
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'start']);
  if (remote) git(dir, ['remote', 'add', 'origin', remote]);
}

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

const base = () => `/api/scopes/${storeScope.id}/openspec`;

describe('OpenSpec target repos (engine)', () => {
  beforeAll(async () => {
    // The temp folders sit inside this repository: git must not find howlness's own repo above them.
    process.env.GIT_CEILING_DIRECTORIES = path.join(repoRoot, '.test-tmp');
    process.env.HOWLNESS_GH_STUB = path.join(import.meta.dirname, 'helpers', 'fake-gh.mjs');
    harness = await startEngine(await freePort());
    store = copyFixture('tdd-store');
    app = tempDir('fixture-app-');
    makeRepo(app, null);
    fs.writeFileSync(path.join(store, 'REPOS.md'), [
      '| Repo | Local path | Remote |',
      '|---|---|---|',
      '| fixture-app | ../not-on-this-machine | |',
      '| fixture-api | ../not-on-this-machine | [Open](https://github.com/acme/fixture-api.git) |',
      '| missing | ../not-on-this-machine | |',
    ].join('\n'));
    fs.writeFileSync(path.join(store, 'REPOS.local.md'), `| Name | Local path |\n|---|---|\n| fixture-app | ${app} |\n`);
    makeRepo(store, 'https://h.example/acme/specs.git');
    storeScope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: store });
    appScope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: app });
  }, 90_000);

  afterAll(async () => {
    await harness?.stop();
    for (const dir of [store, app]) if (dir) removeTempDir(dir);
    if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = ceiling;
    if (ghStub === undefined) delete process.env.HOWLNESS_GH_STUB;
    else process.env.HOWLNESS_GH_STUB = ghStub;
  });

  it('refuses the code stages of a change that has no repos picked', async () => {
    // Nothing picked for the change yet: the proposal exists, so the Code row warns and Apply is closed.
    const before = await harness.api<ChangeRepos>('GET', `${base()}/changes/harden-auth/repos`);
    expect(before).toMatchObject({ change: 'harden-auth', branch: 'feat/harden-auth', branchSource: 'clarify', single: false, hasProposal: true, missing: 0 });
    expect(before.repos).toEqual([]);
    expect(before.warning).toMatch(/No code repo picked yet/);
    const detail = await harness.api<ChangeDetail>('GET', `${base()}/changes/harden-auth`);
    expect(detail.actions.find((action) => action.name === 'Apply')).toMatchObject({ enabled: false, waitText: expect.stringMatching(/No code repo is picked for this change/) });
    await expect(harness.api('POST', `${base()}/changes/harden-auth/stages/Apply`, {})).rejects.toThrow(/Apply cannot start yet/);
    // The workspace-wide repo list is gone with its routes.
    await expect(harness.api('GET', `${base()}/repos`)).rejects.toThrow();
  });

  it('takes the change\'s picks, with the branch from clarify.md and the store\'s pull request', async () => {
    const picked = await harness.api<ChangeRepos>('PUT', `${base()}/changes/harden-auth/repos`, { repos: [{ kind: 'folder', path: app }] });
    expect(picked).toMatchObject({ branch: 'feat/harden-auth', branchSource: 'clarify', missing: 1, warning: null });
    expect(picked.store).toMatchObject({ host: 'h.example', repo: 'acme/specs', current: 'main', pr: { number: 5, state: 'OPEN' } });
    expect(picked.repos).toEqual([expect.objectContaining({ name: path.basename(app), scopeId: appScope.id, state: 'missing', dir: null, self: false })]);
    const prs = await harness.api<OpenSpecPrs>('GET', `${base()}/prs`);
    expect(prs).toMatchObject({ host: 'h.example', repo: 'acme/specs' });
    expect(prs.changes['harden-auth']).toMatchObject({ branch: 'feat/harden-auth', pr: { number: 5 } });
    expect(prs.changes['add-dark-mode']).toMatchObject({ branch: 'feat/add-dark-mode', pr: { number: 5 } });
  });

  it('sets a repo deploy mode and switches it between automatic and manual', async () => {
    const target = { kind: 'folder' as const, path: app };
    const before = await harness.api<ChangeRepos>('GET', `${base()}/changes/harden-auth/repos`);
    expect(before.repos[0]!.deployMode ?? null).toBeNull();
    const picked = await harness.api<ChangeRepos>('PUT', `${base()}/changes/harden-auth/repos/deploy-mode`, { target, deployMode: 'push' });
    expect(picked.repos[0]).toMatchObject({ name: path.basename(app), deployMode: 'push' });
    const manual = await harness.api<ChangeRepos>('PUT', `${base()}/changes/harden-auth/repos/deploy-mode`, { target, deployMode: 'manual' });
    expect(manual.repos[0]).toMatchObject({ name: path.basename(app), deployMode: 'manual' });
    await expect(harness.api('PUT', `${base()}/changes/harden-auth/repos/deploy-mode`, { target, deployMode: 'yes' })).rejects.toThrow(/push or manual/);
    await expect(harness.api('PUT', `${base()}/changes/harden-auth/repos/deploy-mode`, { target: { kind: 'nope' }, deployMode: 'push' })).rejects.toThrow(/Not a repo target/);
  });

  it('detects candidates without picking them, honoring local overrides and remote fallbacks', async () => {
    const result = await harness.api<RepoCandidates>('GET', `${base()}/repo-candidates`);
    expect(result).toEqual({
      candidates: [
        { name: 'fixture-app', target: { kind: 'folder', path: app } },
        { name: 'fixture-api', target: { kind: 'repo', host: 'github.com', repo: 'acme/fixture-api' } },
      ],
      unavailable: [{ name: 'missing', reason: 'Local folder not found; no usable remote' }],
      note: null,
    });
    const untouched = await harness.api<ChangeRepos>('GET', `${base()}/changes/add-dark-mode/repos`);
    expect(untouched.repos).toEqual([]);
  });

  it('suggests only the repositories listed by this proposal without saving picks', async () => {
    const endpoint = `${base()}/changes/add-dark-mode/repo-candidates`;
    const proposal = path.join(store, 'openspec', 'changes', 'add-dark-mode', 'proposal.md');
    const original = fs.readFileSync(proposal, 'utf8');
    try {
      fs.rmSync(proposal);
      expect(await harness.api<RepoCandidates>('GET', endpoint)).toMatchObject({ candidates: [], note: 'No proposal.md found for this change.' });
      fs.writeFileSync(proposal, [
        '## Affected Repositories',
        '<!-- - fixture-api -->',
        '- **Primary:** `fixture-app` — local UI',
        '- **Also touches:** [support](https://git.example/acme/support.git) — remote only',
        '- **Also touches:** none',
        '```md', '- fixture-api', '```',
        '| Impact | Repository |', '|---|---|', '| docs | unlisted |',
        '## Out of scope', '- fixture-api',
      ].join('\n'));
      expect(await harness.api<RepoCandidates>('GET', endpoint)).toEqual({
        candidates: [
          { name: 'fixture-app', target: { kind: 'folder', path: app } },
          { name: 'acme/support', target: { kind: 'repo', host: 'git.example', repo: 'acme/support' } },
        ],
        unavailable: [{ name: 'unlisted', reason: expect.stringContaining('Not found in the repo lists') }],
        note: null,
      });
      expect(await harness.api<ChangeRepos>('GET', `${base()}/changes/add-dark-mode/repos`)).toMatchObject({ repos: [] });
      expect(await harness.api<RepoCandidates>('GET', `${base()}/changes/harden-auth/repo-candidates`))
        .toMatchObject({ candidates: [{ name: 'fixture-app' }], unavailable: [] });
    } finally {
      fs.writeFileSync(proposal, original);
    }
  });

  it('prepares the worktree on the branch, once', async () => {
    const first = await harness.api<PrepareReposResult>('POST', `${base()}/changes/harden-auth/repos/prepare`, {});
    const dir = first.repos.repos[0]!.dir!;
    expect(first.results[0]).toMatchObject({ action: 'created', dir });
    expect(path.resolve(dir).startsWith(path.resolve(harness.dataDir))).toBe(true);
    expect(git(dir, ['symbolic-ref', '--short', 'HEAD'])).toBe('feat/harden-auth');
    expect(git(app, ['symbolic-ref', '--short', 'HEAD'])).toBe('main');
    expect(first.repos).toMatchObject({ missing: 0 });
    const again = await harness.api<PrepareReposResult>('POST', `${base()}/changes/harden-auth/repos/prepare`, {});
    expect(again.results[0]).toMatchObject({ action: 'already', dir });
    // A name the change does not have is a 404; naming an existing repo prepares only it.
    await expect(harness.api('POST', `${base()}/changes/harden-auth/repos/prepare`, { name: 'not-a-repo' })).rejects.toThrow(/404.*No repo named/);
    const named = await harness.api<PrepareReposResult>('POST', `${base()}/changes/harden-auth/repos/prepare`, { name: again.results[0]!.name });
    expect(named.results.map((item) => item.name)).toEqual([again.results[0]!.name]);
    await expect(harness.api('POST', `${base()}/changes/harden-auth/repos/prepare`, { name: '' })).rejects.toThrow(/400/);
  });

  it('starts Apply with the worktree path in its prompt, and offers Open PR', async () => {
    const repos = await harness.api<ChangeRepos>('GET', `${base()}/changes/harden-auth/repos`);
    const dir = repos.repos[0]!.dir!;
    const label = repos.repos[0]!.name;
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/stages/Apply`, {});
    const message = await waitForItem(harness, session.id, (item) => item.kind === 'user');
    expect(message.text).toContain(`The code is in ${label} in its worktree for this change, ${dir} (branch feat/harden-auth)`);
    expect(message.text).toContain('The change\'s branch is feat/harden-auth; this folder is on main.');
    const detail = await harness.api<ChangeDetail>('GET', `${base()}/changes/harden-auth`);
    expect(detail.actions.find((action) => action.name === 'Open PR')).toMatchObject({ enabled: true, kind: 'extra' });
  });

  it('keeps a change\'s repos and Source control columns readable after it is archived', async () => {
    const source = path.join(store, 'openspec', 'changes', 'harden-auth');
    const archived = path.join(store, 'openspec', 'changes', 'archive', '2026-12-21-harden-auth');
    fs.mkdirSync(path.dirname(archived), { recursive: true });
    fs.renameSync(source, archived);
    try {
      const overview = await harness.api<OpenSpecOverview>('GET', base());
      expect(overview.changes.map((change) => change.id)).not.toContain('harden-auth');
      expect(overview.archived.map((change) => change.id)).toContain('2026-12-21-harden-auth');

      // The archived id (with its date) resolves to the archived folder, while the stored repo picks stay under the
      // change's own name: both the repos route and the Source control git route answer with the change's code repo.
      const archivedId = '2026-12-21-harden-auth';
      const repos = await harness.api<ChangeRepos>('GET', `${base()}/changes/${archivedId}/repos`);
      expect(repos.change).toBe('harden-auth');
      expect(repos.repos).toEqual([expect.objectContaining({ name: path.basename(app), state: 'ready' })]);
      const git = await harness.api<{ change: string; columns: ChangeGitColumn[] }>('GET', `${base()}/changes/${archivedId}/git`);
      expect(git.change).toBe('harden-auth');
      expect(git.columns).toEqual([expect.objectContaining({
        name: path.basename(app),
        dir: expect.any(String),
        note: null,
        repo: expect.objectContaining({ branch: 'feat/harden-auth' }),
      })]);
    } finally {
      fs.renameSync(archived, source);
    }
  });

  it('fetches the change repos\' origin on a fresh Source control read', async () => {
    const store2 = copyFixture('tdd-store');
    const root2 = tempDir('fixture-fetch-');
    try {
      const origin = path.join(root2, 'origin.git');
      git(root2, ['init', '-q', '--bare', '-b', 'main', origin]);
      const repo2 = path.join(root2, 'repo');
      fs.mkdirSync(path.join(repo2, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo2, 'src', 'index.ts'), 'export const a = 1;\n');
      git(repo2, ['init', '-q', '-b', 'main']);
      git(repo2, ['add', '-A']);
      git(repo2, ['commit', '-q', '-m', 'start']);
      git(repo2, ['remote', 'add', 'origin', origin]);
      git(repo2, ['push', '-q', 'origin', 'main']);
      git(store2, ['init', '-q', '-b', 'main']);
      git(store2, ['add', '-A']);
      git(store2, ['commit', '-q', '-m', 'store']);
      const scope2 = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: store2 });
      const base2 = `/api/scopes/${scope2.id}/openspec`;
      await harness.api('PUT', `${base2}/changes/add-dark-mode/repos`, { repos: [{ kind: 'folder', path: repo2 }] });
      const prepared = await harness.api<PrepareReposResult>('POST', `${base2}/changes/add-dark-mode/repos/prepare`, {});
      const dir = prepared.repos.repos[0]!.dir!;
      // A second clone pushes the branch the change works on and a commit on top of it.
      const other2 = path.join(root2, 'other');
      git(root2, ['clone', '-q', origin, other2]);
      git(other2, ['checkout', '-q', '-b', 'feat/add-dark-mode']);
      fs.writeFileSync(path.join(other2, 'src', 'index.ts'), 'export const a = 2;\n');
      git(other2, ['add', '-A']);
      git(other2, ['commit', '-q', '-m', 'first']);
      git(other2, ['push', '-q', 'origin', 'feat/add-dark-mode']);
      git(dir, ['fetch', '-q', 'origin']);
      git(dir, ['branch', '--set-upstream-to=origin/feat/add-dark-mode']);
      fs.writeFileSync(path.join(other2, 'src', 'index.ts'), 'export const a = 3;\n');
      git(other2, ['add', '-A']);
      git(other2, ['commit', '-q', '-m', 'second']);
      git(other2, ['push', '-q', 'origin', 'feat/add-dark-mode']);
      // Without a fetch the remote-tracking ref is one commit behind; the fresh read fetches first and sees two.
      const polled = await harness.api<{ columns: ChangeGitColumn[] }>('GET', `${base2}/changes/add-dark-mode/git`);
      expect(polled.columns.find((column) => column.dir)?.repo).toMatchObject({ branch: 'feat/add-dark-mode' });
      const fresh = await harness.api<{ columns: ChangeGitColumn[] }>('GET', `${base2}/changes/add-dark-mode/git?fresh=1`);
      expect(fresh.columns.find((column) => column.dir)?.repo).toMatchObject({
        branch: 'feat/add-dark-mode', upstream: 'origin/feat/add-dark-mode', behind: 2, ahead: 0,
      });
    } finally {
      removeTempDir(store2);
      removeTempDir(root2);
    }
  }, 60_000);
});
