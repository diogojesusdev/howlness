import fs from 'node:fs';
import path from 'node:path';
import type { ChangeSummary, OpenSpecSchemaInfo } from '@howlness/protocol';
import { exec } from '../../exec.js';
import { headBranchSync } from '../../git.js';
import { changeNames, findChange, listChanges, newestFirst } from './changes.js';
import { changeWorktree, defaultBranchOf, ensureBranchWorktree, worktreeSlug } from './repos.js';

/**
 * Where each change's files live (ADR-0074). A change created here gets its own checkout of the specs repo, a git
 * worktree on the change's branch, so two changes never share a folder, a branch or a `git add`. Its place follows
 * from the scope and the change (`<dataDir>/worktrees/<scopeId>/<repo>-openspec-<change>`; the plain `openspec-<change>`
 * of earlier versions is still found), so nothing has to be stored.
 *
 * A change that is only in the workspace's own folder (made before this, by hand, or in a folder without git) stays
 * there: every reader asks `rootOf` and gets the folder that holds the change now.
 */

export interface ChangeHome {
  change: string;
  /** The OpenSpec root inside the worktree (the worktree itself, unless the workspace is a subfolder of its repo). */
  root: string;
  archived: boolean;
}

interface HomeScope {
  id: string;
  path: string;
  /** owner/name of a repo scope; the folder's name stands in without it. */
  repo?: string | null;
}

const PREFIX = 'openspec-';
const LOCAL_FILES = ['REPOS.local.md'];
const GIT_TIMEOUT_MS = 30_000;

/** The repo a folder is in and the folder's path inside it ('' at the top), read from disk; null without git. */
export function repoTop(dir: string): { top: string; prefix: string } | null {
  let current = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(current, '.git'))) return { top: current, prefix: path.relative(current, path.resolve(dir)) };
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

const git = async (cwd: string, args: string[]): Promise<boolean> =>
  (await exec('git', args, { cwd, timeoutMs: GIT_TIMEOUT_MS }).catch(() => null))?.code === 0;

export class ChangeHomes {
  #worktreePath: (scope: HomeScope, slug: string) => string;

  constructor(worktreePath: (scope: HomeScope, slug: string) => string) {
    this.#worktreePath = worktreePath;
  }

  /** The change's checkout: the one on disk (new name, else the legacy `openspec-<change>`), else where it goes. */
  #worktree(scope: HomeScope, change: string): string {
    return changeWorktree((slug) => this.#worktreePath(scope, slug), scope, change).dir;
  }

  #rootIn(scope: HomeScope, worktree: string): string {
    return path.join(worktree, repoTop(scope.path)?.prefix ?? '');
  }

  /**
   * The changes that have their own checkout. A worktree counts for the change it was made for; when that folder is
   * gone from it (renamed there), for the one change it holds that the workspace's folder does not know.
   */
  list(scope: HomeScope): ChangeHome[] {
    const base = path.dirname(this.#worktreePath(scope, worktreeSlug('x', scope)));
    const prefix = worktreeSlug('', scope);
    let names: string[];
    try {
      names = fs.readdirSync(base, { withFileTypes: true }).filter((entry) => entry.isDirectory() && (entry.name.startsWith(prefix) || entry.name.startsWith(PREFIX))).map((entry) => entry.name);
    } catch {
      return [];
    }
    if (!names.length) return [];
    // The folders named for the repo come first: when both names exist for a change, that one is the change's home.
    names.sort((a, b) => Number(b.startsWith(prefix)) - Number(a.startsWith(prefix)));
    const shared = changeNames(scope.path);
    const known = new Set([...shared.active, ...shared.archived]);
    const homes: ChangeHome[] = [];
    for (const name of names) {
      const root = this.#rootIn(scope, path.join(base, name));
      const wanted = name.slice(name.startsWith(prefix) ? prefix.length : PREFIX.length);
      let entry = findChange(root, wanted);
      if (!entry) {
        const own = changeNames(root);
        const other = [...own.active, ...own.archived].filter((item) => !known.has(item));
        entry = other.length === 1 ? findChange(root, other[0]) : null;
      }
      // Merged and archived in the workspace's folder: that copy is the final one.
      if (!entry || (!entry.archived && shared.archived.includes(entry.name))) continue;
      if (homes.some((home) => home.change === entry!.name)) continue;
      homes.push({ change: entry.name, root, archived: entry.archived });
    }
    return homes;
  }

  /** The OpenSpec root that holds `change` (its name, or an archived change's dated folder), else `root`. */
  rootOf(scope: HomeScope, root: string, change: unknown): string {
    if (typeof change !== 'string' || !change) return root;
    const name = /^\d{4}-\d{2}-\d{2}-(.+)$/.exec(change)?.[1];
    const homes = this.list(scope);
    return (homes.find((home) => home.change === change) ?? homes.find((home) => home.change === name))?.root ?? root;
  }

  /** Every change of the workspace by name, wherever its files are. */
  names(scope: HomeScope, root: string): { active: string[]; archived: string[] } {
    const homes = this.list(scope);
    const own = new Set(homes.map((home) => home.change));
    const shared = changeNames(root);
    return {
      active: [...shared.active.filter((name) => !own.has(name)), ...homes.filter((home) => !home.archived).map((home) => home.change)],
      archived: [...shared.archived.filter((name) => !own.has(name)), ...homes.filter((home) => home.archived).map((home) => home.change)],
    };
  }

  /** `listChanges` over the workspace's folder and every change's own checkout, each change once. */
  async listChanges(scope: HomeScope, root: string, schema: OpenSpecSchemaInfo): Promise<{ changes: ChangeSummary[]; archived: ChangeSummary[] }> {
    const homes = this.list(scope);
    const own = new Set(homes.map((home) => home.change));
    const [shared, ...rest] = await Promise.all([
      listChanges(root, schema, (name) => !own.has(name)),
      ...homes.map(async (home) => {
        const found = await listChanges(home.root, schema, (name) => name === home.change);
        const mark = (item: ChangeSummary): ChangeSummary => ({ ...item, folder: home.root, branch: headBranchSync(home.root) ?? defaultBranchOf(home.change) });
        // Archived in its own checkout, the change can still show an open copy only when both exist: archived wins.
        return home.archived ? { changes: [], archived: found.archived.map(mark) } : { changes: found.changes.map(mark), archived: [] };
      }),
    ]);
    return {
      changes: [...shared!.changes, ...rest.flatMap((item) => item.changes)].sort(newestFirst),
      archived: [...shared!.archived, ...rest.flatMap((item) => item.archived)].sort((a, b) => b.id.localeCompare(a.id)),
    };
  }

  /**
   * The folder a new change is written in: its own worktree on `feat/<change>`, or the workspace's folder when it
   * cannot have one (no git, no commit yet, or an `openspec/` that was never committed). Never throws: a change that
   * cannot get its own checkout still starts, the way it always did.
   */
  async ensure(scope: HomeScope, root: string, change: string): Promise<string> {
    const repo = repoTop(root);
    if (!repo) return root;
    const folder = [...repo.prefix.split(path.sep).filter(Boolean), 'openspec'].join('/');
    if (!(await git(repo.top, ['cat-file', '-e', `HEAD:${folder}`]))) return root;
    const worktree = this.#worktree(scope, change);
    try {
      const made = await ensureBranchWorktree(repo.top, worktree, defaultBranchOf(change));
      // The branch is checked out somewhere else (the workspace's own folder, say): work goes on there, as before.
      if (path.resolve(made.dir) !== path.resolve(worktree)) return root;
      const own = this.#rootIn(scope, worktree);
      if (!fs.existsSync(path.join(own, 'openspec'))) {
        if (made.action !== 'already') await this.discard(scope, change);
        return root;
      }
      // Hints the user keeps out of git: the change reads its repos from the folder it works in.
      for (const file of LOCAL_FILES) {
        const from = path.join(root, file);
        const to = path.join(own, file);
        if (fs.existsSync(from) && !fs.existsSync(to)) fs.copyFileSync(from, to);
      }
      return own;
    } catch (error) {
      console.warn(`[openspec] ${change} gets no checkout of its own: ${error instanceof Error ? error.message : String(error)}`);
      return root;
    }
  }

  /** Takes back the worktree of a change that did not start. Git refuses when it holds work, and then it stays. */
  async discard(scope: HomeScope, change: string): Promise<void> {
    const repo = repoTop(scope.path);
    const worktree = this.#worktree(scope, change);
    if (!repo || !fs.existsSync(path.join(worktree, '.git'))) return;
    for (const file of LOCAL_FILES) {
      const copy = path.join(this.#rootIn(scope, worktree), file);
      const from = path.join(scope.path, file);
      if (fs.existsSync(copy) && fs.existsSync(from) && fs.readFileSync(copy).equals(fs.readFileSync(from))) fs.rmSync(copy);
    }
    if (await git(repo.top, ['worktree', 'remove', worktree])) await git(repo.top, ['branch', '-d', defaultBranchOf(change)]);
  }
}
