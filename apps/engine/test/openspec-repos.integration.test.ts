import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChangeDetail, ChangeRepos, OpenSpecPrs, PrepareReposResult, Scope, SessionSummary } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';
import { repoRoot, tempDir } from './helpers/tmp.js';
import { copyFixture } from './openspec/fixtures.js';

/**
 * Target repos on a booted engine (OpenSpec Phase 4.1-4.3): a store whose
 * change names a code repo that is a howlness folder; the repos route maps it,
 * Prepare makes the change's worktree on the branch clarify.md records, Apply
 * hears where it is, and the PR chips come from a fake gh.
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
    fs.writeFileSync(path.join(store, 'REPOS.local.md'), `| Name | Local path |\n|---|---|\n| fixture-app | ${app} |\n`);
    makeRepo(store, 'https://h.example/acme/specs.git');
    storeScope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: store });
    appScope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: app });
  }, 90_000);

  afterAll(() => {
    harness?.stop();
    for (const dir of [store, app]) if (dir) fs.rmSync(dir, { recursive: true, force: true });
    if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = ceiling;
    if (ghStub === undefined) delete process.env.HOWLNESS_GH_STUB;
    else process.env.HOWLNESS_GH_STUB = ghStub;
  });

  it('maps the change\'s repo to the folder scope, with the branch from clarify.md and the store\'s pull request', async () => {
    const repos = await harness.api<ChangeRepos>('GET', `${base()}/changes/harden-auth/repos`);
    expect(repos).toMatchObject({ change: 'harden-auth', branch: 'feat/harden-auth', branchSource: 'clarify', decided: true, missing: 1 });
    expect(repos.store).toMatchObject({ host: 'h.example', repo: 'acme/specs', current: 'main', pr: { number: 5, state: 'OPEN' } });
    expect(repos.repos).toEqual([expect.objectContaining({ name: 'fixture-app', scopeId: appScope.id, state: 'missing', dir: null, self: false })]);
    const prs = await harness.api<OpenSpecPrs>('GET', `${base()}/prs`);
    expect(prs).toMatchObject({ host: 'h.example', repo: 'acme/specs' });
    expect(prs.changes['harden-auth']).toMatchObject({ branch: 'feat/harden-auth', pr: { number: 5 } });
    expect(prs.changes['add-dark-mode']).toMatchObject({ branch: 'feat/add-dark-mode', pr: { number: 5 } });
  });

  it('prepares the worktree on the branch, once', async () => {
    const first = await harness.api<PrepareReposResult>('POST', `${base()}/changes/harden-auth/repos/prepare`, {});
    const dir = first.repos.repos[0]!.dir!;
    expect(first.results[0]).toMatchObject({ name: 'fixture-app', action: 'created', dir });
    expect(path.resolve(dir).startsWith(path.resolve(harness.dataDir))).toBe(true);
    expect(git(dir, ['symbolic-ref', '--short', 'HEAD'])).toBe('feat/harden-auth');
    expect(git(app, ['symbolic-ref', '--short', 'HEAD'])).toBe('main');
    expect(first.repos).toMatchObject({ missing: 0 });
    const again = await harness.api<PrepareReposResult>('POST', `${base()}/changes/harden-auth/repos/prepare`, {});
    expect(again.results[0]).toMatchObject({ action: 'already', dir });
  });

  it('starts Apply with the worktree path in its prompt, and offers Open PR', async () => {
    const repos = await harness.api<ChangeRepos>('GET', `${base()}/changes/harden-auth/repos`);
    const dir = repos.repos[0]!.dir!;
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/stages/Apply`, {});
    const message = await waitForItem(harness, session.id, (item) => item.kind === 'user');
    expect(message.text).toContain(`The code is in fixture-app in its worktree for this change, ${dir} (branch feat/harden-auth)`);
    expect(message.text).toContain('The change\'s branch is feat/harden-auth; this folder is on main.');
    const detail = await harness.api<ChangeDetail>('GET', `${base()}/changes/harden-auth`);
    expect(detail.actions.find((action) => action.name === 'Open PR')).toMatchObject({ enabled: true, kind: 'extra' });
  });
});
