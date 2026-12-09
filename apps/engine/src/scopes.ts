import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Scope, ScopeKind } from '@howlness/protocol';
import { branchExists, cloneRepo, createWorktree, fetchOrigin, isClean, removeWorktree, repoStatus } from './git.js';
import { exec } from './exec.js';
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
}

export class ScopeStore {
  #scopes: Scope[] = [];
  #ordered = false;
  #hooks: ScopeHooks[] = [];

  constructor() {
    const data = readJson<{ scopes?: Scope[]; ordered?: boolean }>(paths.scopes(), {});
    this.#scopes = Array.isArray(data.scopes) ? data.scopes.filter((s) => s?.id) : [];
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
    return out;
  }

  #save(): void {
    writeJson(paths.scopes(), { scopes: this.#scopes, ordered: this.#ordered });
  }

  #sorted(): Scope[] {
    const sorted = this.#ordered ? [...this.#scopes] : [...this.#scopes].sort((a, b) => a.label.localeCompare(b.label));
    // The harness's own checkout is always the first row: it is the app itself.
    return [...sorted.filter((scope) => scope.self), ...sorted.filter((scope) => !scope.self)];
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

  clonePath(host: string, repo: string): string {
    return path.join(paths.clones(), host, ...repo.split('/'));
  }

  worktreePath(scope: Scope, slug: string): string {
    return path.join(paths.worktrees(), scope.id, slug);
  }

  add(input: { kind: ScopeKind; host?: string; repo?: string; path?: string; label?: string }): Scope {
    if (input.kind === 'repo') {
      const host = String(input.host ?? '').trim().toLowerCase();
      const repo = String(input.repo ?? '').trim().replace(/\.git$/, '');
      if (!/^[\w.-]+(:\d+)?$/.test(host)) throw fail('Invalid host');
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw fail('repo must look like owner/name');
      const id = scopeIdOf({ kind: 'repo', host, repo });
      const existing = this.#find(id);
      if (existing) return this.#decorate(existing);
      const scope: Scope = {
        id,
        kind: 'repo',
        host,
        repo,
        label: repo.split('/').pop() ?? repo,
        path: this.clonePath(host, repo),
        addedAt: new Date().toISOString(),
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
    if (existing) return this.#decorate(existing);
    const scope: Scope = {
      id,
      kind: 'folder',
      label: input.label?.trim() || path.basename(dir) || dir,
      path: dir,
      addedAt: new Date().toISOString(),
    };
    this.#push(scope);
    return this.#decorate(scope);
  }

  #push(scope: Scope): void {
    if (this.#scopes.length >= MAX_SCOPES) throw fail(`At most ${MAX_SCOPES} repos and folders can be added`);
    this.#scopes.push(scope);
    this.#save();
  }

  /**
   * Registers the checkout the running engine was started from. It is not a
   * normal scope: sessions there edit the code of this very app, so it is
   * pinned first, never renamed and never removed.
   */
  ensureSelf(dir: string, label = 'howlness'): Scope {
    const resolved = path.resolve(dir);
    const id = scopeIdOf({ kind: 'folder', path: resolved });
    // Exactly one row is the harness: a checkout used earlier stops being it.
    for (const other of this.#scopes) {
      if (other.id !== id) other.self = false;
    }
    const existing = this.#find(id);
    if (existing) {
      const rename = !existing.label || existing.label === path.basename(resolved);
      existing.self = true;
      if (rename) existing.label = label;
      this.#pinFirst(existing);
      this.#save();
      return existing;
    }
    // A folder the user added earlier under the same path becomes the self scope.
    const scope: Scope = {
      id,
      kind: 'folder',
      label,
      path: resolved,
      addedAt: new Date().toISOString(),
      self: true,
    };
    this.#scopes.unshift(scope);
    this.#save();
    return scope;
  }

  #pinFirst(scope: Scope): void {
    this.#scopes = [scope, ...this.#scopes.filter((item) => item.id !== scope.id)];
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
    if (scope.self) throw fail('The harness source keeps its name: it is this app.', 409);
    const name = String(label ?? '').replace(/\s+/g, ' ').trim();
    if (name.length > MAX_LABEL) throw fail(`The name can have at most ${MAX_LABEL} characters`);
    scope.label = name || (scope.kind === 'repo' ? (scope.repo?.split('/').pop() ?? scope.repo ?? 'repo') : path.basename(scope.path));
    this.#save();
    return this.#decorate(scope);
  }

  reorder(ids: string[]): Scope[] {
    if (!Array.isArray(ids)) throw fail('ids must be a list of scope ids');
    const pinned = this.#scopes.filter((scope) => scope.self);
    const current = this.#sorted().filter((scope) => !scope.self);
    const named = [...new Set(ids)].map((id) => current.find((scope) => scope.id === id)).filter(Boolean) as Scope[];
    this.#scopes = [...pinned, ...named, ...current.filter((scope) => !named.includes(scope))];
    this.#ordered = true;
    this.#save();
    return this.list();
  }

  remove(id: string): boolean {
    const target = this.#find(id);
    if (target?.self) throw fail('The harness source is always listed: sessions there change the app you are using.', 409);
    const before = this.#scopes.length;
    this.#scopes = this.#scopes.filter((scope) => scope.id !== id);
    if (this.#scopes.length === before) return false;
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
    if (!fs.existsSync(path.join(dir, '.git'))) {
      fs.rmSync(dir, { recursive: true, force: true });
      await cloneRepo({ host: scope.host, repo: scope.repo, dir });
      return dir;
    }
    await fetchOrigin(dir).catch(() => false);
    if (await isClean(dir)) {
      const status = await repoStatus(dir);
      const base = status.defaultBranch;
      if (base && status.branch !== base) {
        await exec('git', ['checkout', '-q', base], { cwd: dir });
      }
      const current = await repoStatus(dir);
      if (current.branch && current.defaultBranch && current.branch === current.defaultBranch) {
        await exec('git', ['merge', '--ff-only', `origin/${current.defaultBranch}`], { cwd: dir });
      }
    }
    return dir;
  }

  /** Creates the isolated worktree for a session and returns its path. */
  async ensureWorktree(scope: Scope, title: string): Promise<{ cwd: string; branch: string; worktree: string }> {
    const startedAt = performance.now();
    const cloneDir = await this.ensureCwd(scope);
    // One status read gives the base branch; passing it down avoids three more
    // git discovery rounds (each spawn costs 300-600ms on Windows).
    const status = await repoStatus(cloneDir);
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
    if (!worktree || scope.self) throw fail('nothing to remove', 400);
    const cloneDir = scope.path;
    await removeWorktree(cloneDir, worktree);
  }
}
