import fs from 'node:fs';
import path from 'node:path';
import type {
  ChangeRepos, PrepareReposResult, PullRequest, RepoTarget, ReposMdSuggestions, Scope, TargetRepo, WorkspaceRepo, WorkspaceRepos,
} from '@howlness/protocol';
import { exec } from '../../exec.js';
import { detectDefaultBranch, remoteRepo } from '../../git.js';
import { scopeIdOf } from '../../scopes.js';

/**
 * The code repos of an OpenSpec store, set up explicitly (Phase 4.1, redone
 * deterministically on 14 December 2026).
 *
 * - **The store's repos** (`OpenSpecScopeSettings.repos`, kept in
 *   `<dataDir>/openspec/<scopeId>.json`): the setup step of the workspace, a
 *   local folder or a remote repo (cloned on first use). Every entry is a
 *   howlness scope: its id follows from the target, so a repo removed and added
 *   again is the same one. `WorkspaceRepos` says which entries are usable.
 * - **A change's repos** (`changeRepos[change]`): the ones it touches, picked in
 *   the change's Code row or by a stage session through the `openspec_repos`
 *   tool. Empty means nothing is picked yet: code stages are refused until it is
 *   not, and the change says so once its proposal exists.
 * - **A plain OpenSpec root** (no `.openspec-store/store.yaml`) is its own code
 *   repo: one target, no setup, no worktree.
 *
 * Nothing here reads proposal.md, ROUTING.md or REPOS.md to decide: the same
 * store gives the same answer every time. REPOS.md is only read when the user
 * asks for the prefill button (`reposMdSuggestions`), never behind their back.
 *
 * - **Which branch:** clarify.md's `Branch:`, else `feat/<change>`.
 * - **Where:** the change gets its own worktree of each repo on the branch,
 *   `<dataDir>/worktrees/<scopeId>/openspec-<change>`, unless a checkout of the
 *   repo already has the branch (then that one is used).
 *
 * Nothing here pushes, commits, stashes or switches the branch of a checkout.
 */

const GIT_ENV = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
const GIT_TIMEOUT_MS = 30_000;
const WORKTREE_TIMEOUT_MS = 120_000;
const FETCH_TIMEOUT_MS = 60_000;
const STORE_TTL_MS = 30_000;
const MAX_REPOS = 30;
const MAX_CHANGES = 200;
const CHANGE_NAME = /^[\w.-]{1,120}$/;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const samePath = (a: string, b: string) => {
  const norm = (dir: string) => path.resolve(dir).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};

// ---------- repo targets ----------

const HOST = /^[\w.-]+(?::\d+)?$/;
const OWNER_NAME = /^[\w.-]+\/[\w.-]+$/;

/** One stored target, or null when it is not one (`kind` plus a folder path, or a host and `owner/name`). */
export function repoTarget(value: unknown): RepoTarget | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const text = (item: unknown) => (typeof item === 'string' ? item.trim() : '');
  if (raw.kind === 'folder') {
    const dir = text(raw.path);
    return dir ? { kind: 'folder', path: dir } : null;
  }
  if (raw.kind === 'repo') {
    const host = text(raw.host).toLowerCase();
    const repo = text(raw.repo).replace(/\.git$/, '').replace(/^\/+/, '');
    if (!HOST.test(host) || !OWNER_NAME.test(repo)) return null;
    return { kind: 'repo', host, repo };
  }
  return null;
}

/** The identity of a target: the same folder or repo always gives the same key. */
export function repoTargetKey(target: RepoTarget): string {
  if (target.kind === 'folder') {
    const dir = path.resolve(target.path);
    return `folder:${process.platform === 'win32' ? dir.toLowerCase() : dir}`;
  }
  return `repo:${target.host.toLowerCase()}/${target.repo.toLowerCase()}`;
}

/** A list of repo targets, in order, without duplicates or anything unusable (a hand-edited file included). */
export function sanitizeRepoTargets(value: unknown): RepoTarget[] {
  const out: RepoTarget[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(value)) return out;
  for (const item of value) {
    const target = repoTarget(item);
    if (!target) continue;
    const key = repoTargetKey(target);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(target);
    if (out.length >= MAX_REPOS) break;
  }
  return out;
}

/** The per-change selections, keeping only well-named changes and dropping the empty ones. */
export function sanitizeChangeRepos(value: unknown): Record<string, RepoTarget[]> {
  const out: Record<string, RepoTarget[]> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [change, list] of Object.entries(value as Record<string, unknown>)) {
    if (!CHANGE_NAME.test(change)) continue;
    const repos = sanitizeRepoTargets(list);
    if (!repos.length) continue;
    out[change] = repos;
    if (Object.keys(out).length >= MAX_CHANGES) break;
  }
  return out;
}

/** What to call a target without asking the scope store: `owner/name`, or the folder's own name. */
export function repoTargetName(target: RepoTarget): string {
  return target.kind === 'repo' ? target.repo : path.basename(path.resolve(target.path)) || target.path;
}

/** The howlness scope id a target stands for (derived from it, whether or not that scope exists). */
export function scopeIdOfTarget(target: RepoTarget): string {
  return target.kind === 'folder'
    ? scopeIdOf({ kind: 'folder', path: target.path })
    : scopeIdOf({ kind: 'repo', host: target.host, repo: target.repo });
}

/** The scope a target is, or null when it is not added to howlness (any more). */
export function scopeOfTarget(target: RepoTarget, scopes: Scope[]): Scope | null {
  const id = scopeIdOfTarget(target);
  return scopes.find((scope) => scope.id === id) ?? null;
}

// ---------- branch ----------

/** A branch name git accepts and we are willing to pass to it. */
export const validBranchName = (name: unknown): name is string => typeof name === 'string' && /^[\w][\w./-]*$/.test(name)
  && !name.includes('..') && !name.includes('//') && !name.endsWith('/') && !name.endsWith('.') && !name.endsWith('.lock') && name.length <= 120;

export const defaultBranchOf = (change: string): string => `feat/${change}`;

/**
 * The working branch clarify.md records (`- Branch: feat/x`, `**Branch:** \`feat/x\``,
 * or a `## Branch` heading with the name below it). Placeholders and invalid
 * names are ignored: the fallback is `feat/<change>`, as the tdd-workflow schema says.
 */
export function readBranch(clarify: string | null | undefined, change: string): { branch: string; source: 'clarify' | 'default' } {
  const text = String(clarify ?? '');
  const inline = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:working\s+|feature\s+)?branch(?:\s+name)?(?:\*\*|__)?\s*[:：]\s*(?:\*\*|__)?\s*`?([^\s`*,;()]+)`?/im.exec(text);
  const candidates: string[] = inline ? [inline[1]!] : [];
  const heading = /^#{1,6}\s*(?:working\s+|feature\s+)?branch\s*#*\s*$/im.exec(text);
  if (heading) {
    const after = text.slice(heading.index + heading[0].length).split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    const name = after ? /^(?:[-*+]\s+)?`?([^\s`*,;()]+)`?/.exec(after)?.[1] : undefined;
    if (name) candidates.push(name);
  }
  const found = candidates.find((name) => validBranchName(name));
  return found ? { branch: found, source: 'clarify' } : { branch: defaultBranchOf(change), source: 'default' };
}

// ---------- REPOS.md (a one-time prefill, never a decision) ----------

/** One repo of REPOS.md: its name, local path (as written) and remote, when given. */
export interface RepoEntry {
  name: string;
  path: string | null;
  remote: string | null;
}

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim().replace(/^`|`$/g, '').replace(/^\*\*|\*\*$/g, '').trim());
const keepName = (token: string | undefined | null): token is string => !!token && /[a-z0-9]/i.test(token) && !/^(none|n\/a|na|tbd|this|same|single|store|repo|repos|repository|the|all)$/i.test(token);

/** The leading repo name of a bullet or list item: `host/owner/name`, `owner/name` or a bare name, or a GitHub URL. */
function leadToken(text: string): string | null {
  const rest = text.replace(/^\s*(?:\*\*|__)[^*_`]{1,40}?:?(?:\*\*|__)\s*:?\s*/, '');
  const url = /https?:\/\/([^/\s)]+)\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?=[\s)\]/#`*,;:]|$)/.exec(rest);
  if (url) return `${url[1]}/${url[2]}/${url[3]}`;
  const lead = /^[`*_\s[]*([\w.-]+(?:\/[\w.-]+){0,2})[`*_\]]*(?=\s|:|,|$|[-–—(])/.exec(rest);
  return lead ? lead[1]! : null;
}

/**
 * REPOS.md (and REPOS.local.md): a table with a name column and optional
 * local-path and remote columns, or bullets `- name: ../path`.
 */
export function parseReposMd(markdown: string | null | undefined): RepoEntry[] {
  const entries: RepoEntry[] = [];
  const add = (entry: RepoEntry) => {
    if (!keepName(entry.name) || entries.some((item) => item.name.toLowerCase() === entry.name.toLowerCase())) return;
    entries.push(entry);
  };
  const lines = String(markdown ?? '').split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1] ?? '')) {
      const head = cells(line).map((cell) => cell.toLowerCase());
      const nameAt = head.findIndex((cell) => /\b(name|repo|repository)\b/.test(cell));
      const pathAt = head.findIndex((cell) => /\b(path|local|folder|checkout)\b/.test(cell));
      const remoteAt = head.findIndex((cell) => /\b(remote|url|github|origin|clone)\b/.test(cell));
      index += 2;
      for (; index < lines.length && /^\s*\|/.test(lines[index]!); index += 1) {
        const row = cells(lines[index]!);
        const name = leadToken(row[nameAt >= 0 ? nameAt : 0] ?? '');
        if (!name) continue;
        const local = pathAt >= 0 ? row[pathAt] || null : null;
        const remote = remoteAt >= 0 && remoteAt !== pathAt ? row[remoteAt] || null : null;
        add({ name, path: local && !/^(n\/a|-|none)$/i.test(local) ? local : null, remote });
      }
      index -= 1;
      continue;
    }
    const bullet = /^\s*[-*+]\s+(?:\*\*|`)?([\w.-]+(?:\/[\w.-]+){0,2})(?:\*\*|`)?\s*[:–—-]\s*`?([^`\s]+)`?/.exec(line);
    if (bullet && /[\\/]|^\.\.?$/.test(bullet[2]!)) add({ name: bullet[1]!, path: bullet[2]!, remote: null });
  }
  return entries;
}

const readText = (file: string): string => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

/** REPOS.local.md's paths override REPOS.md's (the schema's convention for a machine's own checkouts). */
export function readRepoEntries(root: string): RepoEntry[] {
  const shared = parseReposMd(readText(path.join(root, 'REPOS.md')));
  const local = parseReposMd(readText(path.join(root, 'REPOS.local.md')));
  const merged = shared.map((entry) => {
    const own = local.find((item) => item.name.toLowerCase() === entry.name.toLowerCase());
    return own ? { ...entry, path: own.path ?? entry.path, remote: own.remote ?? entry.remote } : entry;
  });
  for (const entry of local) if (!merged.some((item) => item.name.toLowerCase() === entry.name.toLowerCase())) merged.push(entry);
  return merged;
}

/** `https://host/owner/name(.git)`, `git@host:owner/name(.git)` or `ssh://git@host[:port]/owner/name(.git)`. */
export function parseRemote(url: string | null | undefined): { host: string; repo: string } | null {
  const text = String(url ?? '').trim();
  const match = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|[^@/\s]+@)([^/:\s]+)(?::\d+)?[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(text);
  return match ? { host: match[1]!.toLowerCase(), repo: `${match[2]}/${match[3]}` } : null;
}

/** The `origin` URL in a checkout's own `.git/config` (read from disk: no git spawn). */
export function originOf(dir: string): string | null {
  let config = '';
  try {
    const dotGit = path.join(dir, '.git');
    const stat = fs.statSync(dotGit);
    let gitDir = dotGit;
    if (stat.isFile()) {
      // A worktree: `.git` points at <repo>/.git/worktrees/<name>, whose commondir is the repo's .git.
      const pointer = /gitdir:\s*(.+)/.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trim();
      if (!pointer) return null;
      const worktreeDir = path.resolve(dir, pointer);
      const common = fs.existsSync(path.join(worktreeDir, 'commondir')) ? fs.readFileSync(path.join(worktreeDir, 'commondir'), 'utf8').trim() : '..';
      gitDir = path.resolve(worktreeDir, common);
    }
    config = fs.readFileSync(path.join(gitDir, 'config'), 'utf8');
  } catch {
    return null;
  }
  const section = /\[remote\s+"origin"\]([^[]*)/.exec(config)?.[1] ?? '';
  return /^\s*url\s*=\s*(.+?)\s*$/m.exec(section)?.[1] ?? null;
}

/**
 * What REPOS.md offers the setup: its local paths as folder targets, its remotes
 * as repo targets. A name with neither is listed as `unresolved`; nothing is saved.
 */
export function reposMdSuggestions(root: string): ReposMdSuggestions {
  const entries = readRepoEntries(root);
  const repos: RepoTarget[] = [];
  const unresolved: string[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const target: RepoTarget | null = entry.path
      ? { kind: 'folder', path: path.resolve(root, entry.path) }
      : (() => {
        const remote = parseRemote(entry.remote);
        return remote ? { kind: 'repo', host: remote.host, repo: remote.repo } : null;
      })();
    if (!target) {
      unresolved.push(entry.name);
      continue;
    }
    // A path this machine does not have cannot become a workspace: name it instead of failing the whole prefill.
    if (target.kind === 'folder' && !fs.existsSync(target.path)) {
      missing.push(entry.name);
      continue;
    }
    const key = repoTargetKey(target);
    if (seen.has(key)) continue;
    seen.add(key);
    repos.push(target);
  }
  const note = !fs.existsSync(path.join(root, 'REPOS.md'))
    ? 'This store has no REPOS.md to read.'
    : entries.length
      ? null
      : 'REPOS.md names no repo: it needs a table with a name column (and a path or remote), or bullets "- name: ../path".';
  return { repos, unresolved, missing, note };
}

// ---------- git ----------

async function git(dir: string, args: string[], timeoutMs = GIT_TIMEOUT_MS): Promise<{ ok: boolean; out: string; err: string }> {
  const result = await exec('git', args, { cwd: dir, env: GIT_ENV, timeoutMs });
  return { ok: result.code === 0, out: result.stdout.trim(), err: (result.stderr || result.stdout).trim().split('\n').slice(-3).join(' ') };
}

/** The branch a checkout is on (null when detached or not a repo) and how many files are uncommitted. */
export async function checkoutState(dir: string): Promise<{ git: boolean; current: string | null; changed: number }> {
  if (!fs.existsSync(dir)) return { git: false, current: null, changed: 0 };
  const [head, status] = await Promise.all([
    git(dir, ['symbolic-ref', '--short', '-q', 'HEAD']),
    git(dir, ['status', '--porcelain']),
  ]);
  if (!status.ok) return { git: false, current: null, changed: 0 };
  return { git: true, current: head.ok ? head.out : null, changed: status.out ? status.out.split('\n').filter(Boolean).length : 0 };
}

/** The checkout of `repoDir` (itself or one of its worktrees) that has `branch` checked out, or null. */
export async function worktreeWithBranch(repoDir: string, branch: string): Promise<string | null> {
  const { out } = await git(repoDir, ['worktree', 'list', '--porcelain']);
  let current: string | null = null;
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) current = line.slice('worktree '.length).trim();
    else if (line.trim() === `branch refs/heads/${branch}` && current && fs.existsSync(current)) return path.resolve(current);
  }
  return null;
}

const locks = new Map<string, Promise<unknown>>();
/** Git work on one repo runs one at a time: two worktree adds of a repo must not overlap. */
function locked<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(task);
  locks.set(key, run);
  void run.finally(() => { if (locks.get(key) === run) locks.delete(key); }).catch(() => undefined);
  return run;
}

/**
 * Makes sure `branch` is checked out for the change: the checkout that already
 * has it, or a new worktree at `worktree` (the local branch, else a tracking
 * branch of `origin/<branch>`, else a new branch from the default branch).
 * Idempotent; it never switches the branch of an existing checkout.
 */
export function ensureBranchWorktree(repoDir: string, worktree: string, branch: string): Promise<{ dir: string; action: 'created' | 'checked-out' | 'already'; from: string | null }> {
  if (!validBranchName(branch)) return Promise.reject(fail(`"${branch}" is not a valid branch name`));
  return locked(path.resolve(repoDir).toLowerCase(), async () => {
    if (fs.existsSync(path.join(worktree, '.git'))) {
      const state = await checkoutState(worktree);
      if (state.git && state.current === branch) return { dir: worktree, action: 'already' as const, from: null };
      if (state.git) throw fail(`${worktree} is on ${state.current ?? 'a detached HEAD'}, not ${branch}. Switch it back or remove it.`, 409);
    }
    const elsewhere = await worktreeWithBranch(repoDir, branch);
    if (elsewhere) return { dir: elsewhere, action: 'already' as const, from: null };
    if (fs.existsSync(worktree) && fs.readdirSync(worktree).length) throw fail(`${worktree} exists and is not a checkout of ${branch}. Move it away and try again.`, 409);
    const remotes = (await git(repoDir, ['remote'])).out.split(/\r?\n/).filter(Boolean);
    if (remotes.includes('origin')) await git(repoDir, ['fetch', '--quiet', '--no-tags', 'origin'], FETCH_TIMEOUT_MS);
    await git(repoDir, ['worktree', 'prune']);
    fs.mkdirSync(path.dirname(worktree), { recursive: true });
    const has = async (ref: string) => (await git(repoDir, ['rev-parse', '--verify', '--quiet', ref])).ok;
    let args: string[];
    let action: 'created' | 'checked-out' = 'checked-out';
    let from: string | null = null;
    if (await has(`refs/heads/${branch}`)) {
      args = ['worktree', 'add', '--quiet', worktree, branch];
    } else if (await has(`refs/remotes/origin/${branch}`)) {
      from = `origin/${branch}`;
      args = ['worktree', 'add', '--quiet', '--track', '-b', branch, worktree, from];
    } else {
      const base = (await detectDefaultBranch(repoDir)) ?? 'HEAD';
      from = base !== 'HEAD' && (await has(`refs/remotes/origin/${base}`)) ? `origin/${base}` : base;
      action = 'created';
      args = ['worktree', 'add', '--quiet', '--no-track', '-b', branch, worktree, from];
    }
    const added = await git(repoDir, args, WORKTREE_TIMEOUT_MS);
    if (!added.ok) throw fail(`git worktree add failed: ${added.err}`, 409);
    return { dir: worktree, action, from };
  });
}

// ---------- the store's setup ----------

/** The per-scope OpenSpec settings as the repo setup uses them (see `OpenSpecState`). */
export interface RepoSettings {
  repos(scopeId: string): RepoTarget[];
  changeRepos(scopeId: string, change: string): RepoTarget[];
  setRepos(scopeId: string, repos: unknown): { repos: RepoTarget[] };
  setChangeRepos(scopeId: string, change: string, repos: unknown): unknown;
  pruneChangeRepos(scopeId: string, known: Set<string>): void;
}

/** What TargetRepos needs from the core. */
export interface TargetRepoDeps {
  /** Every scope (decorated or not; only id, kind, path, host, repo, label and clone are read). */
  scopes: () => Scope[];
  /** The scope with this id, decorated (its clone state included), or null. */
  scope: (id: string) => Scope | null;
  /** Adds a repo or folder scope (idempotent; a repo scope is cloned the first time it is used). */
  addScope: (target: RepoTarget) => Scope;
  /** Where a scope's worktrees live (`ScopeStore.worktreePath`). */
  worktreePath: (scope: Scope, slug: string) => string;
  /** The checkout of a scope, cloned on first use (`ScopeStore.ensureCwd`). */
  ensureCwd: (scope: Scope) => Promise<string>;
  /** The pull request of a branch (`GitHubHosts.prFor`); none in tests without gh. */
  prFor?: (host: string, repo: string, branch: string) => Promise<PullRequest | null>;
  /** The store's saved setup (the per-scope OpenSpec settings). */
  settings: RepoSettings;
}

export const worktreeSlug = (change: string) => `openspec-${change.replace(/[^\w.-]+/g, '-')}`;

/** One configured repo of the store, with whether it can be used now. */
export function workspaceRepo(target: RepoTarget, scopes: Scope[]): WorkspaceRepo {
  const scope = scopeOfTarget(target, scopes);
  const base = {
    target,
    scopeId: scopeIdOfTarget(target),
    name: scope?.label || repoTargetName(target),
    path: scope?.path ?? (target.kind === 'folder' ? path.resolve(target.path) : null),
    host: scope?.host ?? (target.kind === 'repo' ? target.host : null),
    repo: scope?.repo ?? (target.kind === 'repo' ? target.repo : null),
    cloning: scope?.kind === 'repo' && scope.clone?.state === 'cloning',
  };
  if (!scope) {
    return {
      ...base,
      state: 'missing',
      note: target.kind === 'folder'
        ? `${path.resolve(target.path)} is not a howlness folder (any more): add it again`
        : `${target.host}/${target.repo} is not a howlness repo (any more): add it again, it is cloned then`,
    };
  }
  if (scope.kind === 'repo') {
    if (scope.clone?.state === 'failed') return { ...base, state: 'error', note: scope.clone.error || 'the clone failed' };
    if (scope.clone?.state !== 'ready') {
      return { ...base, state: 'missing', note: `cloning ${scope.host}/${scope.repo} into ${scope.path}` };
    }
    return { ...base, state: 'ready', note: null };
  }
  if (!fs.existsSync(scope.path)) return { ...base, state: 'error', note: `${scope.path} does not exist` };
  return { ...base, state: 'ready', note: null };
}

/** The store's setup as the panel shows it; a plain OpenSpec root has nothing to set up. */
export function workspaceReposOf(scope: Scope, scopes: Scope[], stored: RepoTarget[]): WorkspaceRepos {
  if (!scope.openspec?.storeId) return { single: true, repos: [], unset: 0 };
  const repos = stored.map((target) => workspaceRepo(target, scopes));
  return { single: false, repos, unset: repos.filter((item) => item.state !== 'ready').length };
}

/** What the change needs and has not: the reason a code stage is refused, or the panel's warning. */
export const NO_REPOS_PICKED = 'No code repo is picked for this change: choose the repos it touches in its Code row '
  + '(or let the agent record them with the openspec_repos tool).';

const prSafe = async (deps: TargetRepoDeps, host: string | null, repo: string | null, branch: string): Promise<PullRequest | null> => {
  if (!deps.prFor || !host || !repo) return null;
  return deps.prFor(host, repo, branch).catch(() => null);
};

/** The `{target repos}` text of the stage prompts. */
export function describeTargets(repos: ChangeRepos, root: string): string | null {
  if (!repos.repos.length) return null;
  const parts = repos.repos.map((target) => {
    if (target.self) return `this folder (${root}${target.current ? `, on ${target.current}` : ''})`;
    const label = target.repo ?? target.name;
    switch (target.state) {
      case 'ready': return `${label} in its worktree for this change, ${target.dir} (branch ${repos.branch})`;
      case 'missing': return `${label} (no worktree for this change yet: Apply creates it, or Prepare in the OpenSpec panel; do not work in ${target.scopeLabel ? `${target.scopeLabel}'s` : 'its'} own checkout)`;
      case 'no-scope': return `${label} (not set up in howlness any more: ask the user to add it again in the Code row before you work there)`;
      default: return `${label} (${target.note ?? 'not usable'})`;
    }
  });
  const ready = repos.repos.some((target) => !target.self && target.state === 'ready');
  return `${parts.join('; ')}${ready ? '. Each worktree belongs to this change: edit, commit and push only there, and do not switch its branch' : ''}`;
}

export const OPEN_PR = 'Open PR';

/** Why Open PR cannot start for this store, or null: it needs a GitHub repo to open the pull request in. */
export function openPrGate(store: { git: boolean; repo: string | null }): string | null {
  if (!store.git) return 'needs the folder to be a git repo';
  if (!store.repo) return 'needs a GitHub remote (origin) to open the pull request in';
  return null;
}

/** What the repo resolution reads of a change. */
export interface ChangeRef {
  name: string;
  /** Absolute path of the change folder. */
  dir: string;
}

/** A target as the panel shows it, before git was asked about it. */
interface PlannedTarget {
  target: RepoTarget;
  name: string;
  self: boolean;
  source: TargetRepo['source'];
  scope: Scope | null;
  note: string | null;
  suggest: RepoTarget | null;
}

/**
 * The repos of a change for the panel, the prompts and the code checks, the
 * workspace setup, and the Prepare action. Git and gh are asked on every call
 * (cheap reads; PRs are cached by the host); the store's own remote is cached
 * for a moment.
 */
export class TargetRepos {
  #deps: TargetRepoDeps;
  #store = new Map<string, { at: number; value: { git: boolean; host: string | null; repo: string | null } }>();

  constructor(deps: TargetRepoDeps) {
    this.#deps = deps;
  }

  /** The store's GitHub repo, read from its scope or `origin`. */
  async storeRemote(scope: Scope, root: string): Promise<{ git: boolean; host: string | null; repo: string | null }> {
    const cached = this.#store.get(root);
    if (cached && Date.now() - cached.at < STORE_TTL_MS) return cached.value;
    let value: { git: boolean; host: string | null; repo: string | null };
    if (scope.kind === 'repo') {
      value = { git: true, host: scope.host ?? null, repo: scope.repo ?? null };
    } else {
      const inside = await git(root, ['rev-parse', '--is-inside-work-tree']);
      const url = inside.ok ? originOf(root) ?? (await git(root, ['remote', 'get-url', 'origin'])).out : null;
      const remote = parseRemote(url);
      value = { git: inside.ok && inside.out === 'true', host: remote?.host ?? null, repo: remote?.repo ?? null };
    }
    this.#store.set(root, { at: Date.now(), value });
    return value;
  }

  /** The change's branch: clarify.md's, else `feat/<change>`. */
  branchOf(change: ChangeRef): { branch: string; source: 'clarify' | 'default' } {
    return readBranch(readText(path.join(change.dir, 'clarify.md')), change.name);
  }

  /** The pull request of a branch in a GitHub repo (null without gh, a remote, or a PR). */
  prOf(remote: { host: string | null; repo: string | null }, branch: string): Promise<PullRequest | null> {
    return prSafe(this.#deps, remote.host, remote.repo, branch);
  }

  // ---------- the workspace setup ----------

  /** The store's configured repos, as the setup card shows them. */
  workspace(scope: Scope): WorkspaceRepos {
    this.#adopt(this.#deps.settings.repos(scope.id));
    return workspaceReposOf(scope, this.#deps.scopes(), this.#deps.settings.repos(scope.id));
  }

  /**
   * Replaces the store's repo list. A target that is not a scope yet is added as
   * one (a remote repo is cloned on first use); removing one leaves the scope
   * itself alone, so it stays a workspace of its own.
   */
  updateWorkspace(scope: Scope, repos: unknown): WorkspaceRepos {
    const wanted = sanitizeRepoTargets(repos);
    // A target that is not a workspace yet becomes one (a repo is cloned on first use); a folder that is gone is
    // refused here, before the list is saved, so the list never holds a target the engine just failed to add.
    for (const target of wanted) if (!scopeOfTarget(target, this.#deps.scopes())) this.#deps.addScope(target);
    this.#deps.settings.setRepos(scope.id, wanted);
    return this.workspace(scope);
  }

  /** What REPOS.md offers the setup (nothing is saved: the user picks). */
  prefill(root: string): ReposMdSuggestions {
    return reposMdSuggestions(root);
  }

  // ---------- a change's repos ----------

  /**
   * The repos a change targets right now: its own pick, else the store's workspace repos (the setup the user already
   * gave, e.g. from REPOS.md), so a new change works on them without being told again. Empty only when neither is set.
   */
  selected(scope: Scope, change: string): RepoTarget[] {
    const own = this.#deps.settings.changeRepos(scope.id, change);
    return own.length ? own : this.#deps.settings.repos(scope.id);
  }

  /** Why a store's change cannot work yet, or null: nothing picked, or the store itself only. */
  needsRepos(scope: Scope, change: string): string | null {
    if (!scope.openspec?.storeId) return null;
    return this.selected(scope, change).length ? null : NO_REPOS_PICKED;
  }

  /** Replaces a change's repos (an empty list forgets the choice), then answers with the change's state. */
  async updateChange(scope: Scope, root: string, change: ChangeRef, repos: unknown): Promise<ChangeRepos> {
    const wanted = sanitizeRepoTargets(repos);
    for (const target of wanted) if (!scopeOfTarget(target, this.#deps.scopes())) this.#deps.addScope(target);
    this.#deps.settings.setChangeRepos(scope.id, change.name, wanted);
    return this.resolve(scope, root, change);
  }

  /** Forgets the selections of changes that are no longer in the store. */
  prune(scope: Scope, known: Set<string>): void {
    this.#deps.settings.pruneChangeRepos(scope.id, known);
  }

  /** A listed repo or folder the app does not know yet becomes a background scope (not a workspace); one that cannot be added stays unset. */
  #adopt(targets: RepoTarget[]): void {
    for (const target of targets) {
      if (scopeOfTarget(target, this.#deps.scopes())) continue;
      try { this.#deps.addScope(target); } catch { /* the row keeps saying why it is not usable */ }
    }
  }

  #plan(target: RepoTarget, scope: Scope, root: string): PlannedTarget {
    const self = target.kind === 'folder' && samePath(target.path, root);
    const known = self ? scope : scopeOfTarget(target, this.#deps.scopes());
    return { target, name: known?.label || repoTargetName(target), self, source: 'change', scope: known, note: null, suggest: known ? null : target };
  }

  #selfPlan(scope: Scope, root: string): PlannedTarget {
    return { target: { kind: 'folder', path: root }, name: scope.label || path.basename(root), self: true, source: 'self', scope, note: null, suggest: null };
  }

  async #row(planned: PlannedTarget, branch: string, change: string, root: string, prs: boolean): Promise<TargetRepo> {
    const scope = planned.scope;
    const base: TargetRepo = {
      name: planned.name,
      target: planned.target,
      self: planned.self,
      source: planned.source,
      scopeId: scope?.id ?? null,
      scopeLabel: scope?.label ?? null,
      host: scope?.host ?? (planned.target.kind === 'repo' ? planned.target.host : null),
      repo: scope?.repo ?? (planned.target.kind === 'repo' ? planned.target.repo : null),
      dir: null,
      worktree: null,
      state: 'ready',
      current: null,
      changed: 0,
      note: planned.note,
      suggest: planned.suggest,
      pr: null,
    };
    if (planned.self) {
      const state = await checkoutState(root);
      base.dir = root;
      base.current = state.current;
      base.changed = state.changed;
      if (!state.git) base.note = 'not a git repo';
      else if (state.current !== branch) base.note = `on ${state.current ?? 'a detached HEAD'}: sessions switch to ${branch} before they commit`;
    } else if (!scope) {
      base.state = 'no-scope';
      base.note = planned.target.kind === 'folder'
        ? `${path.resolve(planned.target.path)} is not a howlness folder (any more): add it again`
        : `${planned.target.host}/${planned.target.repo} is not a howlness repo (any more): add it again`;
    } else {
      base.worktree = this.#deps.worktreePath(scope, worktreeSlug(change));
      const own = await checkoutState(scope.path);
      if (own.git && own.current === branch) {
        base.dir = scope.path;
      } else if (fs.existsSync(path.join(base.worktree, '.git'))) {
        base.dir = base.worktree;
      } else if (own.git) {
        base.dir = await worktreeWithBranch(scope.path, branch);
      } else if (scope.kind === 'folder') {
        base.state = 'error';
        base.note = fs.existsSync(scope.path) ? `${scope.path} is not a git repo` : `${scope.path} does not exist`;
      }
      if (base.dir) {
        const state = base.dir === scope.path ? own : await checkoutState(base.dir);
        base.current = state.current;
        base.changed = state.changed;
        if (state.current !== branch) base.note = `the worktree is on ${state.current ?? 'a detached HEAD'}, not ${branch}`;
      } else if (base.state === 'ready') {
        base.state = 'missing';
      }
    }
    // A folder scope has no GitHub repo of its own: the checkout's `origin` tells which one its pull request is in.
    if (prs && !planned.self && base.dir && !(base.host && base.repo)) {
      const remote = await remoteRepo(base.dir).catch(() => null);
      if (remote) { base.host = remote.host; base.repo = remote.repo; }
    }
    if (prs && !planned.self) base.pr = await prSafe(this.#deps, base.host, base.repo, branch);
    return base;
  }

  /** The repos of a change, their branch state and pull requests. */
  async resolve(scope: Scope, root: string, change: ChangeRef, options: { prs?: boolean } = {}): Promise<ChangeRepos> {
    const prs = options.prs !== false;
    const single = !scope.openspec?.storeId;
    const picked = single ? [] : this.selected(scope, change.name);
    this.#adopt(picked);
    const { branch, source } = this.branchOf(change);
    const planned = single
      ? [this.#selfPlan(scope, root)]
      : picked.map((target) => this.#plan(target, scope, root));
    const [repos, remote, storeState] = await Promise.all([
      Promise.all(planned.map((target) => this.#row(target, branch, change.name, root, prs))),
      this.storeRemote(scope, root),
      checkoutState(root),
    ]);
    const storePr = prs ? await prSafe(this.#deps, remote.host, remote.repo, branch) : null;
    for (const target of repos) if (target.self) target.pr = storePr;
    const hasProposal = fs.existsSync(path.join(change.dir, 'proposal.md'));
    return {
      change: change.name,
      branch,
      branchSource: source,
      single,
      hasProposal,
      warning: !single && !picked.length && hasProposal ? NO_REPOS_PICKED : null,
      store: { current: storeState.current, host: remote.host, repo: remote.repo, pr: storePr },
      repos,
      missing: repos.filter((target) => target.state === 'missing').length,
    };
  }

  /** Creates the missing worktrees on the change's branch (cloning a repo scope on first use). */
  async prepare(scope: Scope, root: string, change: ChangeRef): Promise<PrepareReposResult> {
    const { branch } = this.branchOf(change);
    const single = !scope.openspec?.storeId;
    if (!single) this.#adopt(this.selected(scope, change.name));
    const planned = single ? [this.#selfPlan(scope, root)] : this.selected(scope, change.name).map((target) => this.#plan(target, scope, root));
    const results: PrepareReposResult['results'] = [];
    for (const target of planned) {
      if (target.self || !target.scope) {
        results.push({
          name: target.name,
          action: 'skipped',
          dir: target.self ? root : null,
          note: target.self ? 'the store itself' : 'not set up in howlness (add it again in the Code row)',
        });
        continue;
      }
      const known = target.scope;
      try {
        const repoDir = known.kind === 'repo' ? await this.#deps.ensureCwd(known) : known.path;
        const done = await ensureBranchWorktree(repoDir, this.#deps.worktreePath(known, worktreeSlug(change.name)), branch);
        results.push({ name: target.name, action: done.action, dir: done.dir, note: done.from ? `from ${done.from}` : null });
      } catch (error) {
        results.push({ name: target.name, action: 'failed', dir: null, note: error instanceof Error ? error.message : String(error) });
      }
    }
    return { repos: await this.resolve(scope, root, change, { prs: false }), results };
  }
}
