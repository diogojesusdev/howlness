import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Scope, ScopeClone, ScopeKind } from '@howlness/protocol';
import { branchExists, cloneRepo, createWorktree, fetchOrigin, isClean, remoteRepoCached, removeWorktree, repoStatus, sameRemote } from './git.js';
import { exec } from './exec.js';
import { membersOf, workspaceOf } from './multi-repo.js';
import { paths } from './paths.js';
import { readJson, writeJson } from './store.js';

const MAX_SCOPES = 100;
const MAX_LABEL = 80;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const normalizePath = (dir: string) => (process.platform === 'win32' ? path.resolve(dir).toLowerCase() : path.resolve(dir));

export function scopeIdOf(input: { kind: ScopeKind; host?: string; repo?: string; path?: string }): string {
  const basis = input.kind === 'repo'
    ? `repo:${String(input.host).toLowerCase()}/${String(input.repo).toLowerCase()}`
    : `folder:${normalizePath(String(input.path))}`;
  return `${input.kind === 'repo' ? 'r' : 'f'}-${crypto.createHash('sha1').update(basis).digest('hex').slice(0, 10)}`;
}

export function slugify(text: string, maxWords = 5): string {
  const words = String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, maxWords);
  return words.join('-').slice(0, 48) || 'task';
}

export function branchNameFor(title: string, key = 'TASK'): string {
  return `howl/${String(key).toUpperCase()}-${slugify(title)}`;
}

export interface ScopeHooks {
  /** Adds computed, feature-owned fields to a scope on its way out (never persisted). Return the scope itself to add nothing. */
  decorate?: (scope: Scope) => Scope;
  /** A scope was removed from the list. */
  removed?: (id: string) => void;
  /** The clone state of a repo scope changed (started, failed, finished). */
  cloneChanged?: (id: string, clone: ScopeClone) => void;
}

/** Repo clones that run at once when the app prepares them in the background (startup, a repo just added, Retry). */
export const MAX_PARALLEL_CLONES = 2;

/** One readable line of a clone failure, without credentials a remote URL or a token might carry. */
export function cloneErrorText(error: unknown): string {
  const text = (error instanceof Error ? error.message : String(error))
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1')
    .replace(/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '***')
    .replace(/^git clone failed:\s*/i, '')
    .replace(/Cloning into '[^']*'\.{0,3}\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (text || 'git clone failed').slice(0, 300);
}

export class ScopeStore {
  #scopes: Scope[] = [];
  #ordered = false;
  #hooks: ScopeHooks[] = [];
  /** Clones in flight by scope id, so a session started mid-clone waits for it instead of wiping the half-written folder. */
  #cloning = new Map<string, Promise<void>>();
  /** Where each repo's clone stands (not stored: a restart re-derives it from the disk and `prepareAll`). */
  #cloneState = new Map<string, ScopeClone>();
  #queue: Array<() => void> = [];
  #active = 0;

  constructor() {
    const data = readJson<{ scopes?: Scope[]; ordered?: boolean }>(paths.scopes(), {});
    this.#scopes = Array.isArray(data.scopes) ? data.scopes.filter((s) => s?.id) : [];
    // Stored data can still carry `self`, the flag of the removed harness scope.
    for (const scope of this.#scopes) delete (scope as { self?: boolean }).self;
    // `internal` is derived from the folder's path on every read, so a stored one would only go stale.
    for (const scope of this.#scopes) delete (scope as { internal?: boolean }).internal;
    this.#ordered = data.ordered === true;
  }

  /** Lets a feature module decorate scopes and hear about removals without the store knowing it. */
  use(hooks: ScopeHooks): void {
    this.#hooks.push(hooks);
  }

  #decorate(scope: Scope): Scope {
    let out = scope;
    for (const hook of this.#hooks) {
      if (!hook.decorate) continue;
      try {
        out = hook.decorate(out);
      } catch (error) {
        console.error('[scopes] decorate failed', error);
      }
    }
    if (out.kind === 'repo') out = { ...out, clone: this.#cloneOf(out) };
    const group = this.#groupOf(scope.id);
    if (group) out = { ...out, group: group.id };
    // Last, so no feature's decoration can drop it: the app's own folder is never a normal workspace.
    return this.isInternal(out) ? { ...out, internal: true } : out;
  }

  /** The multi-repo workspace that lists `id` as a member, or null. */
  #groupOf(id: string): Scope | null {
    return this.#scopes.find((scope) => scope.members?.includes(id)) ?? null;
  }

  /**
   * The multi-repo workspace a session of `scopeId` belongs to: the workspace itself, or the one its repo is in.
   * Null for a repo or folder that is in none.
   */
  workspaceOf(scopeId: string): Scope | null {
    return workspaceOf(this, scopeId);
  }

  /** The member scopes of a multi-repo workspace, in its order (members since removed are skipped). */
  membersOf(group: Scope): Scope[] {
    return membersOf(this, group);
  }

  /** Why `ids` cannot be the members of `groupId` (null for a new workspace), or the cleaned list. */
  #validMembers(ids: unknown, groupId: string | null): string[] {
    if (!Array.isArray(ids)) throw fail('members must be a list of workspace ids');
    const out: string[] = [];
    for (const raw of ids) {
      const id = String(raw ?? '').trim();
      if (!id || out.includes(id)) continue;
      const scope = this.#find(id);
      if (!scope) throw fail(`There is no workspace with id ${id}`, 404);
      if (scope.members) throw fail(`${scope.label} is a multi-repo workspace itself; it cannot be inside another one`);
      if (this.isInternal(scope) || scope.background) throw fail(`${scope.label} is not a workspace you added`);
      const other = this.#groupOf(id);
      if (other && other.id !== groupId) throw fail(`${scope.label} is already in the multi-repo workspace ${other.label}; remove it there first`, 409);
      out.push(id);
    }
    return out;
  }

  /** A new multi-repo workspace: a folder the app owns, listing `members` (each in no other workspace). */
  createGroup(input: { label?: string; members?: unknown }): Scope {
    const label = String(input.label ?? '').replace(/\s+/g, ' ').trim();
    if (!label) throw fail('Give the workspace a name');
    if (label.length > MAX_LABEL) throw fail(`The name can have at most ${MAX_LABEL} characters`);
    const members = this.#validMembers(input.members ?? [], null);
    const dir = path.join(paths.multiRepo(), crypto.randomBytes(5).toString('hex'));
    fs.mkdirSync(dir, { recursive: true });
    const scope: Scope = { id: scopeIdOf({ kind: 'folder', path: dir }), kind: 'folder', label, path: dir, addedAt: new Date().toISOString(), members };
    this.#push(scope);
    return this.#decorate(scope);
  }

  /** Replaces the repos of a multi-repo workspace. Removed ones become normal workspaces again; nothing else changes. */
  setMembers(groupId: string, ids: unknown): Scope {
    const group = this.#find(groupId);
    if (!group) throw fail('scope not found', 404);
    if (!group.members) throw fail(`${group.label} is not a multi-repo workspace`);
    group.members = this.#validMembers(ids, group.id);
    this.#save();
    return this.#decorate(group);
  }

  /**
   * Whether this is the app's own folder (sessions that belong to no repo or folder). It is matched by its
   * path, so a `scopes.json` written before the rail hid it — with a label like "Scratch" — needs no migration.
   */
  isInternal(scope: Pick<Scope, 'path'>): boolean {
    return !!scope.path && normalizePath(scope.path) === normalizePath(paths.scratch());
  }

  #cloneOf(scope: Scope): ScopeClone {
    if (fs.existsSync(path.join(scope.path, '.git')) && !this.#cloning.has(scope.id)) return { state: 'ready' };
    return this.#cloneState.get(scope.id) ?? { state: 'cloning' };
  }

  #setClone(scope: Scope, clone: ScopeClone): void {
    const before = this.#cloneState.get(scope.id);
    if (before && before.state === clone.state && before.error === clone.error) return;
    this.#cloneState.set(scope.id, clone);
    for (const hook of this.#hooks) {
      try {
        hook.cloneChanged?.(scope.id, clone);
      } catch (error) {
        console.error('[scopes] cloneChanged hook failed', error);
      }
    }
  }

  #save(): void {
    writeJson(paths.scopes(), { scopes: this.#scopes, ordered: this.#ordered });
  }

  #sorted(): Scope[] {
    return this.#ordered ? [...this.#scopes] : [...this.#scopes].sort((a, b) => a.label.localeCompare(b.label));
  }

  list(): Scope[] {
    return this.#sorted().map((scope) => this.#decorate(scope));
  }

  #find(id: string): Scope | null {
    return this.#scopes.find((scope) => scope.id === id) ?? null;
  }

  get(id: string): Scope | null {
    const scope = this.#find(id);
    return scope ? this.#decorate(scope) : null;
  }

  /**
   * A normal folder workspace whose checkout's `origin` is the same repository as `host/repo`, or null. Used by PR
   * reviews so a review reuses the folder workspace the user already has instead of registering a duplicate repo
   * scope. Background and internal folders are not workspaces the user sees, so they never match.
   */
  async folderForRepo(host: string, repo: string): Promise<Scope | null> {
    for (const scope of this.#sorted()) {
      if (scope.kind !== 'folder' || scope.background || this.isInternal(scope)) continue;
      if (sameRemote(await remoteRepoCached(scope.path), host, repo)) return this.#decorate(scope);
    }
    return null;
  }

  clonePath(host: string, repo: string): string {
    return path.join(paths.clones(), host, ...repo.split('/'));
  }

  worktreePath(scope: Scope, slug: string): string {
    return path.join(paths.worktrees(), scope.id, slug);
  }

  add(input: { kind: ScopeKind; host?: string; repo?: string; path?: string; label?: string; background?: boolean }): Scope {
    if (input.kind === 'repo') {
      const host = String(input.host ?? '').trim().toLowerCase();
      const repo = String(input.repo ?? '').trim().replace(/\.git$/, '');
      if (!/^[\w.-]+(:\d+)?$/.test(host)) throw fail('Invalid host');
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw fail('repo must look like owner/name');
      const id = scopeIdOf({ kind: 'repo', host, repo });
      const existing = this.#find(id);
      if (existing) return this.#decorate(this.#reveal(existing, input.background));
      const scope: Scope = {
        id,
        kind: 'repo',
        host,
        repo,
        label: repo.split('/').pop() ?? repo,
        path: this.clonePath(host, repo),
        addedAt: new Date().toISOString(),
        ...(input.background ? { background: true } : {}),
      };
      this.#push(scope);
      return this.#decorate(scope);
    }
    const raw = String(input.path ?? '').trim();
    if (!raw || !path.isAbsolute(raw)) throw fail('Give the full path of the folder');
    const dir = path.resolve(raw);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(dir);
    } catch {
      throw fail(`The folder does not exist: ${dir}`);
    }
    if (!stat.isDirectory()) throw fail(`Not a folder: ${dir}`);
    const id = scopeIdOf({ kind: 'folder', path: dir });
    const existing = this.#find(id);
    if (existing) return this.#decorate(this.#reveal(existing, input.background));
    const scope: Scope = {
      id,
      kind: 'folder',
      label: input.label?.trim() || path.basename(dir) || dir,
      path: dir,
      addedAt: new Date().toISOString(),
      ...(input.background ? { background: true } : {}),
    };
    this.#push(scope);
    return this.#decorate(scope);
  }

  /** Adding a background scope by hand makes it a normal workspace; the app re-adding it changes nothing. */
  #reveal(scope: Scope, background?: boolean): Scope {
    if (background || !scope.background) return scope;
    delete scope.background;
    this.#save();
    return scope;
  }

  #push(scope: Scope): void {
    if (this.#scopes.length >= MAX_SCOPES) throw fail(`At most ${MAX_SCOPES} repos and folders can be added`);
    this.#scopes.push(scope);
    this.#save();
  }

  scratch(): Scope {
    const dir = paths.scratch();
    fs.mkdirSync(dir, { recursive: true });
    const id = scopeIdOf({ kind: 'folder', path: dir });
    const existing = this.#find(id);
    if (existing) return this.#decorate(existing);
    const scope: Scope = {
      id,
      kind: 'folder',
      label: 'Scratch',
      path: dir,
      addedAt: new Date().toISOString(),
    };
    this.#push(scope);
    return this.#decorate(scope);
  }

  rename(id: string, label: string): Scope | null {
    const scope = this.#find(id);
    if (!scope) return null;
    const name = String(label ?? '').replace(/\s+/g, ' ').trim();
    if (name.length > MAX_LABEL) throw fail(`The name can have at most ${MAX_LABEL} characters`);
    scope.label = name || (scope.kind === 'repo' ? (scope.repo?.split('/').pop() ?? scope.repo ?? 'repo') : path.basename(scope.path));
    this.#save();
    return this.#decorate(scope);
  }

  reorder(ids: string[]): Scope[] {
    if (!Array.isArray(ids)) throw fail('ids must be a list of scope ids');
    const current = this.#sorted();
    const named = [...new Set(ids)].map((id) => current.find((scope) => scope.id === id)).filter(Boolean) as Scope[];
    this.#scopes = [...named, ...current.filter((scope) => !named.includes(scope))];
    this.#ordered = true;
    this.#save();
    return this.list();
  }

  remove(id: string): boolean {
    const before = this.#scopes.length;
    this.#scopes = this.#scopes.filter((scope) => scope.id !== id);
    if (this.#scopes.length === before) return false;
    // A repo removed from the app leaves its multi-repo workspace too; removing the workspace leaves its repos as they are.
    for (const scope of this.#scopes) if (scope.members?.includes(id)) scope.members = scope.members.filter((member) => member !== id);
    this.#save();
    for (const hook of this.#hooks) hook.removed?.(id);
    return true;
  }

  /**
   * The directory a session of this scope runs in. For repos this clones on
   * first use and refreshes the default branch when the clone is clean.
   */
  async ensureCwd(scope: Scope): Promise<string> {
    if (scope.kind === 'folder') {
      if (!fs.existsSync(scope.path)) throw fail(`The folder does not exist: ${scope.path}`, 409);
      return scope.path;
    }
    if (!scope.host || !scope.repo) throw fail('repo scope without host/repo', 500);
    const dir = scope.path;
    const running = this.#cloning.get(scope.id);
    if (running) {
      await running;
      return dir;
    }
    if (!fs.existsSync(path.join(dir, '.git'))) {
      const clone = (async () => {
        this.#setClone(scope, { state: 'cloning' });
        try {
          fs.rmSync(dir, { recursive: true, force: true });
          await cloneRepo({ host: scope.host!, repo: scope.repo!, dir });
        } catch (error) {
          this.#cloning.delete(scope.id);
          this.#setClone(scope, { state: 'failed', error: cloneErrorText(error) });
          throw error;
        }
        this.#cloning.delete(scope.id);
        this.#setClone(scope, { state: 'ready' });
      })();
      this.#cloning.set(scope.id, clone);
      await clone;
      return dir;
    }
    await fetchOrigin(dir).catch(() => false);
    if (await isClean(dir)) {
      // Fresh: the answer decides a checkout, and the previous line may already be stale after `fetch`.
      const status = await repoStatus(dir, { fresh: true });
      const base = status.defaultBranch;
      if (base && status.branch !== base) {
        await exec('git', ['checkout', '-q', base], { cwd: dir });
      }
      const current = await repoStatus(dir, { fresh: true });
      if (current.branch && current.defaultBranch && current.branch === current.defaultBranch) {
        await exec('git', ['merge', '--ff-only', `origin/${current.defaultBranch}`], { cwd: dir });
      }
    }
    return dir;
  }

  /**
   * Clones a repo scope in the background (right after it is added, at engine start, on Retry), so the
   * first session does not pay for it; at most MAX_PARALLEL_CLONES run at once, the rest wait their turn.
   * It never rejects: a failure is kept as the scope's `clone` state, and the next `ensureCwd` tries again.
   */
  prepare(scope: Scope): Promise<void> {
    if (scope.kind !== 'repo' || fs.existsSync(path.join(scope.path, '.git')) || this.#cloning.has(scope.id)) return Promise.resolve();
    this.#setClone(scope, { state: 'cloning' });
    return new Promise<void>((resolve) => {
      const run = () => {
        this.#active += 1;
        this.ensureCwd(scope)
          .catch((error) => console.error(`[scopes] clone of ${scope.host}/${scope.repo} failed: ${cloneErrorText(error)}`))
          .finally(() => {
            this.#active -= 1;
            this.#queue.shift()?.();
            resolve();
          });
      };
      if (this.#active < MAX_PARALLEL_CLONES) run();
      else this.#queue.push(run);
    });
  }

  /** At engine start: every repo scope whose clone is missing is cloned again. */
  prepareAll(): Promise<void[]> {
    return Promise.all(this.#scopes.map((scope) => this.prepare(scope)));
  }

  /** Creates the isolated worktree for a session and returns its path. */
  async ensureWorktree(scope: Scope, title: string): Promise<{ cwd: string; branch: string; worktree: string }> {
    const startedAt = performance.now();
    const cloneDir = await this.ensureCwd(scope);
    // One status read gives the base branch; passing it down avoids three more
    // git discovery rounds (each spawn costs 300-600ms on Windows). Fresh: a worktree cut from a stale branch would
    // be cut from the wrong base.
    const status = await repoStatus(cloneDir, { fresh: true });
    const base = status.defaultBranch ?? 'main';
    if (status.branch && status.branch !== base) {
      throw fail(`The clone is not on its default branch (${status.branch}); it cannot cut a worktree now`, 409);
    }
    let branch = branchNameFor(title);
    let suffix = 2;
    let exists = await branchExists(cloneDir, branch);
    while (exists) {
      branch = `${branchNameFor(title)}-${suffix++}`;
      exists = await branchExists(cloneDir, branch);
    }
    const worktreePath = this.worktreePath(scope, branch.replace(/^howl\//, ''));
    await createWorktree({ cloneDir, worktreePath, branch, base, exists });
    if (process.env.HOWLNESS_DEBUG) console.error(`[worktree] ready in ${(performance.now() - startedAt).toFixed(0)}ms`);
    return { cwd: worktreePath, branch, worktree: worktreePath };
  }

  async removeWorktreeFor(scope: Scope, worktree: string): Promise<void> {
    // Folder scopes cut worktrees from the folder's own repository, repos from the app's clone: both live at scope.path.
    if (!worktree) throw fail('nothing to remove', 400);
    const cloneDir = scope.path;
    await removeWorktree(cloneDir, worktree);
  }
}
