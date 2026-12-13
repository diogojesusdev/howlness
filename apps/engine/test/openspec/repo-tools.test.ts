import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RepoTarget, Scope } from '@howlness/protocol';
import { openspecBridge, TurnTracker } from '../../src/features/openspec/tools.js';
import type { StageRunner } from '../../src/features/openspec/runner.js';
import { repoTargetKey, sanitizeRepoTargets, scopeIdOfTarget, scopeOfTarget, TargetRepos, type RepoSettings } from '../../src/features/openspec/repos.js';
import { tempDir } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

/**
 * `openspec_repos`: how a stage session records the code repos a change works
 * in. The store's workspace list is the user's (the tool only reads it), and a
 * change can name a folder or a repo that list does not have: the engine adds
 * the howlness workspace for it.
 */
let store = '';
let scope: Scope;
let scopes: Scope[];
let settings: RepoSettings;

function memorySettings(): RepoSettings {
  const repos = new Map<string, RepoTarget[]>();
  const changes = new Map<string, Record<string, RepoTarget[]>>();
  return {
    repos: (scopeId) => repos.get(scopeId) ?? [],
    changeRepos: (scopeId, change) => changes.get(scopeId)?.[change] ?? [],
    setRepos: (scopeId, value) => {
      const next = sanitizeRepoTargets(value);
      repos.set(scopeId, next);
      return { repos: next };
    },
    setChangeRepos: (scopeId, change, value) => {
      const map = changes.get(scopeId) ?? {};
      changes.set(scopeId, map);
      const next = sanitizeRepoTargets(value);
      if (next.length) map[change] = next;
      else delete map[change];
    },
    pruneChangeRepos: () => undefined,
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
  it('lists an empty setup and an empty change, and says what that means', async () => {
    const text = await bridge().repos!({ action: 'list' });
    expect(text).toContain('Change harden-auth has no code repos picked yet');
    expect(text).toContain('The workspace has no code repos set up yet');
  });

  it('works on the workspace repos until the change picks its own', async () => {
    const api = { kind: 'repo', host: 'github.com', repo: 'acme/api' } as const;
    const web = { kind: 'repo', host: 'github.com', repo: 'acme/web' } as const;
    settings.setRepos('f-store', [api, web]);
    const text = await bridge().repos!({ action: 'list' });
    expect(text).toContain('Change harden-auth works in:');
    expect(text).toContain('- acme/api');
    expect(text).toContain('- acme/web');
    // Removing one starts the change's own pick from what it showed.
    await bridge().repos!({ action: 'remove', repos: ['github.com/acme/web'] });
    expect(settings.changeRepos('f-store', 'harden-auth').map(repoTargetKey)).toEqual([repoTargetKey(api)]);
  });

  it('records a folder and a remote repo for the change, adding the workspaces they need', async () => {
    const app = tempDir('repos-tool-app-');
    try {
      const text = await bridge().repos!({ action: 'set', repos: [app, 'github.com/acme/api'] });
      expect(text).toContain('Change harden-auth works in:');
      expect(text).toContain(`- ${path.basename(app)}: the change has no worktree there yet`);
      expect(text).toContain('- acme/api: the change has no worktree there yet');
      // Both are howlness workspaces now, and neither was in the store's list: the user may want them there.
      expect(scopes.map((item) => item.id)).toContain(scopeIdOfTarget({ kind: 'folder', path: app }));
      expect(scopes.some((item) => item.kind === 'repo' && item.repo === 'acme/api')).toBe(true);
      expect(text).toMatch(/is not in the workspace's repo list/);
      expect(settings.changeRepos('f-store', 'harden-auth').map(repoTargetKey)).toEqual([
        repoTargetKey({ kind: 'folder', path: app }), repoTargetKey({ kind: 'repo', host: 'github.com', repo: 'acme/api' }),
      ]);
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

  it('reads the store\'s workspace list without changing it', async () => {
    const app = tempDir('repos-tool-app-');
    try {
      settings.setRepos('f-store', [{ kind: 'folder', path: app }]);
      const text = await bridge().repos!({ action: 'list' });
      expect(text).toContain(`The workspace's code repos (the user's list, not yours to change):`);
      expect(text).toContain(`- ${path.basename(app)} (${app})`);
      // Listing does not pick anything, and it does not touch the workspace.
      expect(settings.changeRepos('f-store', 'harden-auth')).toEqual([]);
      expect(settings.repos('f-store')).toHaveLength(1);
    } finally {
      fs.rmSync(app, { recursive: true, force: true });
    }
  });
});
