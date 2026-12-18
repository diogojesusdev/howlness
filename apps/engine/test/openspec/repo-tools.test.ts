import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeployMode, RepoTarget, Scope } from '@howlness/protocol';
import { openspecBridge, TurnTracker } from '../../src/features/openspec/tools.js';
import type { StageRunner } from '../../src/features/openspec/runner.js';
import { repoTargetKey, sanitizeRepoTargets, scopeIdOfTarget, scopeOfTarget, TargetRepos, type RepoSettings } from '../../src/features/openspec/repos.js';
import { tempDir } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

/**
 * `openspec_repos`: how a stage session records the code repos a change works
 * in. There is no workspace list: a change can name any folder or repo and the
 * engine adds the howlness workspace for it. An agent may remove what it added,
 * never what the user picked.
 */
let store = '';
let scope: Scope;
let scopes: Scope[];
let settings: RepoSettings;

function memorySettings(): RepoSettings {
  const changes = new Map<string, Record<string, RepoTarget[]>>();
  const agents = new Map<string, Record<string, string[]>>();
  const modes = new Map<string, Record<string, DeployMode>>();
  const manual = new Map<string, Record<string, Record<string, number>>>();
  return {
    changeRepos: (scopeId, change) => changes.get(scopeId)?.[change] ?? [],
    allChangeRepos: (scopeId) => sanitizeRepoTargets(Object.values(changes.get(scopeId) ?? {}).flat()),
    agentRepos: (scopeId, change) => agents.get(scopeId)?.[change] ?? [],
    setChangeRepos: (scopeId, change, value, agentKeys = []) => {
      const map = changes.get(scopeId) ?? {};
      changes.set(scopeId, map);
      const next = sanitizeRepoTargets(value);
      if (next.length) map[change] = next;
      else delete map[change];
      const own = agents.get(scopeId) ?? {};
      agents.set(scopeId, own);
      own[change] = agentKeys;
    },
    pruneChangeRepos: () => undefined,
    deployModes: (scopeId) => modes.get(scopeId) ?? {},
    setDeployMode: (scopeId, target, mode) => {
      const map = modes.get(scopeId) ?? {};
      modes.set(scopeId, map);
      const key = repoTargetKey(target);
      if (mode) map[key] = mode;
      else delete map[key];
    },
    manualDeploys: (scopeId, change) => manual.get(scopeId)?.[change] ?? {},
    deployWorkflows: () => ({}),
    setDeployWorkflow: () => undefined as never,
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
  };
}

const addScope = (target: RepoTarget): Scope => {
  const found = scopeOfTarget(target, scopes);
  if (found) return found;
  // The real ScopeStore refuses a folder that is not on the disk; the tool has to hear that.
  if (target.kind === 'folder' && !fs.existsSync(target.path)) throw Object.assign(new Error(`The folder does not exist: ${target.path}`), { status: 400 });
  const created: Scope = target.kind === 'repo'
    ? { id: scopeIdOfTarget(target), kind: 'repo', label: target.repo.split('/')[1]!, path: `/clones/${target.repo}`, host: target.host, repo: target.repo, addedAt: '', clone: { state: 'cloning' } }
    : { id: scopeIdOfTarget(target), kind: 'folder', label: path.basename(target.path), path: target.path, addedAt: '' };
  scopes.push(created);
  return created;
};

const bridge = () => openspecBridge({
  runner: {} as unknown as StageRunner,
  turns: new TurnTracker(),
  scope: () => scope,
  sessionId: 'applier',
  change: 'harden-auth',
  repos: new TargetRepos({
    scopes: () => scopes,
    scope: (id) => scopes.find((item) => item.id === id) ?? null,
    addScope,
    worktreePath: (item, slug) => path.join('/worktrees', item.id, slug),
    ensureCwd: async (item) => item.path,
    settings,
  }),
});

beforeEach(() => {
  store = copyFixture('tdd-store');
  scope = {
    id: 'f-store', kind: 'folder', label: 'store', path: store, addedAt: '',
    openspec: { root: store, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null },
  };
  scopes = [scope];
  settings = memorySettings();
});

afterEach(() => {
  fs.rmSync(store, { recursive: true, force: true });
});

describe('the openspec_repos tool', () => {
  it('lists an empty change and points at REPOS.md for candidates', async () => {
    const text = await bridge().repos!({ action: 'list' });
    expect(text).toContain('Change harden-auth has no code repos picked yet');
    expect(text).toContain('REPOS.md');
  });

  it('records a folder and a remote repo for the change, adding the workspaces they need', async () => {
    const app = tempDir('repos-tool-app-');
    try {
      const text = await bridge().repos!({ action: 'set', repos: [app, 'github.com/acme/api'] });
      expect(text).toContain('Change harden-auth works in:');
      expect(text).toContain(`- ${path.basename(app)}: the change has no worktree there yet`);
      expect(text).toContain('- acme/api: the change has no worktree there yet');
      expect(scopes.map((item) => item.id)).toContain(scopeIdOfTarget({ kind: 'folder', path: app }));
      expect(scopes.some((item) => item.kind === 'repo' && item.repo === 'acme/api')).toBe(true);
      expect(settings.changeRepos('f-store', 'harden-auth').map(repoTargetKey)).toEqual([
        repoTargetKey({ kind: 'folder', path: app }), repoTargetKey({ kind: 'repo', host: 'github.com', repo: 'acme/api' }),
      ]);
      // Everything an agent adds is marked as the agent's.
      expect(settings.agentRepos('f-store', 'harden-auth')).toHaveLength(2);
    } finally {
      fs.rmSync(app, { recursive: true, force: true });
    }
  });

  it('adds and removes one repo at a time, and refuses what is not a folder path or a repo', async () => {
    const app = tempDir('repos-tool-app-');
    try {
      await bridge().repos!({ action: 'add', repos: ['github.com/acme/api'] });
      const bad = await bridge().repos!({ action: 'add', repos: [app, 'not a repo'] });
      expect(bad).toMatch(/Not changed: not a repo is neither a full folder path nor host\/owner\/name/);
      expect(settings.changeRepos('f-store', 'harden-auth')).toHaveLength(1);
      const removed = await bridge().repos!({ action: 'remove', repos: ['github.com/acme/api'] });
      expect(removed).toContain('Change harden-auth has no code repos picked yet');
      expect(settings.changeRepos('f-store', 'harden-auth')).toEqual([]);
      // A folder the disk does not have cannot become a workspace: the tool says so instead of saving it.
      const missing = await bridge().repos!({ action: 'set', repos: [path.join(app, 'nope')] });
      expect(missing).toMatch(/^Not changed: /);
    } finally {
      fs.rmSync(app, { recursive: true, force: true });
    }
  });

  it('never removes a repo the user picked, but removes one it added itself', async () => {
    const api = { kind: 'repo', host: 'github.com', repo: 'acme/api' } as const;
    const web = { kind: 'repo', host: 'github.com', repo: 'acme/web' } as const;
    const repos = new TargetRepos({
      scopes: () => scopes, scope: (id) => scopes.find((item) => item.id === id) ?? null, addScope,
      worktreePath: (item, slug) => path.join('/worktrees', item.id, slug), ensureCwd: async (item) => item.path, settings,
    });
    const ref = { name: 'harden-auth', dir: path.join(store, 'openspec', 'changes', 'harden-auth') };
    // The user picks api; the agent adds web.
    await repos.updateChange(scope, store, ref, [api]);
    const text1 = await bridge().repos!({ action: 'add', repos: ['github.com/acme/web'] });
    expect(text1).toContain('- acme/api [picked by the user: only they remove it]');
    expect(text1).not.toContain('- acme/web [picked');
    const kept = await bridge().repos!({ action: 'remove', repos: ['github.com/acme/api', 'github.com/acme/web'] });
    expect(kept).toContain('acme/api stays: the user picked it');
    expect(settings.changeRepos('f-store', 'harden-auth').map(repoTargetKey)).toEqual([repoTargetKey(api)]);
    // A "set" that leaves the user's pick out still keeps it.
    await bridge().repos!({ action: 'set', repos: ['github.com/acme/web'] });
    expect(settings.changeRepos('f-store', 'harden-auth').map(repoTargetKey).sort()).toEqual([repoTargetKey(api), repoTargetKey(web)].sort());
    // The user, in the panel, can drop anything.
    await repos.updateChange(scope, store, ref, []);
    expect(settings.changeRepos('f-store', 'harden-auth')).toEqual([]);
  });
});
