import fs from 'node:fs';
import path from 'node:path';
import { MAX_CHANGE_REPOS } from '@howlness/protocol';
import type {
  ChangeRepos, DeployMode, DeployWorkflowChoice, PrepareReposResult, PullRequest, RepoTarget, Scope, TargetRepo,
} from '@howlness/protocol';
import { exec } from '../../exec.js';
import { detectDefaultBranch, remoteRepoCached } from '../../git.js';
import { scopeIdOf } from '../../scopes.js';
import { CHANGE_SLACK_MS } from './checks.js';

/**
 * The code repos of an OpenSpec change, picked per change (Phase 4.1, redone
 * deterministically on 14 December 2026, and again when the workspace-wide list went).
 *
 * - **A change's repos** (`changeRepos[change]`, kept in
 *   `<dataDir>/openspec/<scopeId>.json`): the ones it touches, a local folder or a
 *   remote repo (cloned on first use), each a howlness scope whose id follows from
 *   the target. Picked in the change's Code row, or by a stage session through the
 *   `openspec_repos` tool. Empty means nothing is picked yet: code stages are refused
 *   until it is not, and the change says so once its proposal exists.
 * - **Who picked:** `agentRepos[change]` lists the repos an agent added. An agent may
 *   take those off again; the user's own picks only the user removes.
 * - **A plain OpenSpec root** (no `.openspec-store/store.yaml`) is its own code
 *   repo: one target, no setup, no worktree.
 *
 * Nothing here reads proposal.md, ROUTING.md or REPOS.md to decide: the same
 * store gives the same answer every time. Agents read REPOS.md themselves as a hint
 * for which repos to name.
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
const MAX_CHANGES = 200;
const CHANGE_NAME = /^[\w.-]{1,120}$/;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const normDir = (dir: string): string => {
  const full = path.resolve(dir).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? full.toLowerCase() : full;
};
/** The same folder, whatever the trailing slash (and, on Windows, the casing). */
export const samePath = (a: string, b: string): boolean => normDir(a) === normDir(b);

/** The main checkout a git folder belongs to: itself, or the repo a worktree was cut from. */
export function mainCheckout(top: string): string {
  try {
    const dotGit = path.join(top, '.git');
    if (!fs.statSync(dotGit).isFile()) return top;
    const pointer = /gitdir:\s*(.+)/.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trim();
    if (!pointer) return top;
    const own = path.resolve(top, pointer);
    const common = path.resolve(own, fs.readFileSync(path.join(own, 'commondir'), 'utf8').trim());
    return path.basename(common) === '.git' ? path.dirname(common) : top;
  } catch {
    return top;
  }
}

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
    if (out.length >= MAX_CHANGE_REPOS) break;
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

const checkoutKey = (dir: string): string => `dir:${normDir(mainCheckout(dir))}`;
const remoteKey = (host: string, repo: string): string => repoTargetKey({ kind: 'repo', host, repo });

/**
 * Every key a target is known by: its own, its main checkout (a worktree counts as the checkout it was cut from) and
 * its GitHub repo (a howlness repo scope at that folder, or its `origin`). Two targets that share a key are one repo:
 * a folder that is a clone of a picked `host/owner/name`, or a worktree of a picked folder.
 */
export function repoIdentity(target: RepoTarget, scopes: Scope[]): string[] {
  const keys = new Set([repoTargetKey(target)]);
  const known = scopeOfTarget(target, scopes);
  if (target.kind === 'repo') {
    if (known?.path) keys.add(checkoutKey(known.path));
    return [...keys];
  }
  const main = mainCheckout(path.resolve(target.path));
  keys.add(checkoutKey(main));
  const owner = known?.host && known.repo ? known : scopes.find((scope) => !!scope.host && !!scope.repo && (samePath(scope.path, main) || samePath(scope.path, target.path)));
  if (owner?.host && owner.repo) keys.add(remoteKey(owner.host, owner.repo));
  const remote = parseRemote(originOf(main));
  if (remote) keys.add(remoteKey(remote.host, remote.repo));
  return [...keys];
}

/** Whether two targets are the same repo, however each one names it. */
export function sameRepo(a: RepoTarget, b: RepoTarget, scopes: Scope[]): boolean {
  if (repoTargetKey(a) === repoTargetKey(b)) return true;
  const known = new Set(repoIdentity(a, scopes));
  return repoIdentity(b, scopes).some((key) => known.has(key));
}

/**
 * The targets with one entry per repo, in order: a later name for a repo already listed is dropped, unless it is
 * `preferred` (the user's own pick) and the one listed is not, in which case it takes that place.
 */
export function dedupeTargets(targets: RepoTarget[], scopes: Scope[], preferred: (target: RepoTarget) => boolean = () => false): RepoTarget[] {
  const kept: Array<{ target: RepoTarget; keys: Set<string> }> = [];
  for (const target of targets) {
    const keys = repoIdentity(target, scopes);
    const twin = kept.find((item) => keys.some((key) => item.keys.has(key)));
    if (!twin) {
      kept.push({ target, keys: new Set(keys) });
      continue;
    }
    for (const key of keys) twin.keys.add(key);
    if (preferred(target) && !preferred(twin.target)) twin.target = target;
  }
  return kept.map((item) => item.target);
}

/** A folder target in a worktree names the checkout it was cut from: the change gets its own worktree of that. */
function canonicalTarget(target: RepoTarget): RepoTarget {
  if (target.kind !== 'folder') return target;
  const main = mainCheckout(path.resolve(target.path));
  return samePath(main, target.path) ? target : { kind: 'folder', path: main };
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

const readText = (file: string): string => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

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

/** When the branch head was committed (ms), or null when that branch has no commit yet. */
async function headCommitAt(source: string | null, branch: string): Promise<number | null> {
  if (!source || !fs.existsSync(source)) return null;
  const result = await git(source, ['log', '-1', '--format=%cI', branch]);
  const at = result.ok ? Date.parse(result.out) : NaN;
  return Number.isFinite(at) ? at : null;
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
 * What Prepare will do for a scoped target with no worktree yet, one action per line. It mirrors `prepare`: clone a
 * missing repo scope, fetch origin when there is one, create the worktree, and check out the branch (the existing local
 * branch, a tracking branch of `origin/<branch>`, else a new branch from the default branch).
 */
async function prepareSteps(scope: Scope, worktree: string, branch: string): Promise<string[]> {
  if (fs.existsSync(worktree) && !fs.existsSync(path.join(worktree, '.git')) && fs.readdirSync(worktree).length) {
    return [`Move ${worktree} away first: it exists and is not a checkout of ${branch}.`];
  }
  const lines: string[] = [];
  if (scope.kind === 'repo' && !fs.existsSync(path.join(scope.path, '.git'))) {
    lines.push(`Clone ${scope.host}/${scope.repo} into ${scope.path}`);
    lines.push(`Create the worktree ${worktree}`);
    lines.push(`Check out branch ${branch}: track origin/${branch} if it exists, else a new branch from the default branch`);
    return lines;
  }
  const repoDir = scope.path;
  const agent = scope.kind === 'repo' || fs.existsSync(path.join(repoDir, '.git'));
  if (agent && originOf(repoDir)) lines.push('Fetch origin');
  lines.push(`Create the worktree ${worktree}`);
  const has = async (ref: string) => (await git(repoDir, ['rev-parse', '--verify', '--quiet', ref])).ok;
  if (agent && await has(`refs/heads/${branch}`)) {
    lines.push(`Check out the existing local branch ${branch}`);
  } else if (agent && await has(`refs/remotes/origin/${branch}`)) {
    lines.push(`Check out ${branch} tracking origin/${branch}`);
  } else {
    const base = agent ? await detectDefaultBranch(repoDir) : null;
    const from = base && await has(`refs/remotes/origin/${base}`) ? `origin/${base}` : base;
    lines.push(from ? `Check out a new branch ${branch} from ${from}` : `Check out a new branch ${branch} from the default branch`);
  }
  return lines;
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

/** The per-scope OpenSpec settings as the repo picks use them (see `OpenSpecState`). */
export interface RepoSettings {
  changeRepos(scopeId: string, change: string): RepoTarget[];
  allChangeRepos(scopeId: string): RepoTarget[];
  agentRepos(scopeId: string, change: string): string[];
  setChangeRepos(scopeId: string, change: string, repos: unknown, agentKeys?: string[]): unknown;
  pruneChangeRepos(scopeId: string, known: Set<string>): void;
  /** The deploy mode picked per repo target, app-wide (by target key); an absent key is unchosen. */
  deployModes(): Record<string, DeployMode>;
  setDeployMode(target: RepoTarget, mode: DeployMode | null): unknown;
  /** One change's manual deploy marks, by repo target key (the pushed head time each covers). */
  manualDeploys(scopeId: string, change: string): Record<string, number>;
  /** The manual-deploy workflow and last inputs remembered per repo target, app-wide. */
  deployWorkflows(): Record<string, DeployWorkflowChoice>;
  setDeployWorkflow(target: RepoTarget, choice: DeployWorkflowChoice | null): unknown;
  setManualDeploy(scopeId: string, change: string, target: RepoTarget, headAt: number | null, deployed: boolean): unknown;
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
  /** When a change's K8s env cluster links were last set (ms), for the manual-deploy pending state. */
  linkedAt?: (scopeId: string, change: string) => number | null;
}

const safeSegment = (value: string): string => value.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');

/** The repo's own name (the part after `owner/`, else the folder's name), safe for a folder name; derived, never stored. */
export const repoSlug = (scope: { repo?: string | null; path: string }): string =>
  safeSegment(scope.repo ? scope.repo.split('/').pop() ?? '' : path.basename(path.resolve(scope.path)));

/** The name worktrees had before they were prefixed with the repo: still recognised where it is on disk. */
export const legacyWorktreeSlug = (change: string) => `openspec-${change.replace(/[^\w.-]+/g, '-')}`;

/**
 * A change's worktree folder: `<repo>-openspec-<change>`, so editor windows of the several repos of one change have
 * different titles. Without a usable repo name it is the plain `openspec-<change>`.
 */
export const worktreeSlug = (change: string, scope?: { repo?: string | null; path: string }): string => {
  const repo = scope ? repoSlug(scope) : '';
  return repo ? `${repo}-${legacyWorktreeSlug(change)}` : legacyWorktreeSlug(change);
};

const hasCheckout = (dir: string): boolean => fs.existsSync(path.join(dir, '.git'));

/** Where a change's worktree is, or goes: the one on disk (new name first, then the legacy one), else the new name. */
export function changeWorktree(worktreePath: (slug: string) => string, scope: { repo?: string | null; path: string }, change: string): { dir: string; fresh: string; legacy: string; exists: boolean } {
  const fresh = worktreePath(worktreeSlug(change, scope));
  const legacy = worktreePath(legacyWorktreeSlug(change));
  const dir = hasCheckout(fresh) ? fresh : hasCheckout(legacy) ? legacy : fresh;
  return { dir, fresh, legacy, exists: hasCheckout(dir) };
}

/** The panel's warning: only what is wrong, because the picker that fixes it sits right below. */
export const NO_REPOS_WARNING = 'No code repo picked yet.';

/** The reason a code stage is refused: it can show far from the picker, so it says where to go. */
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
 * One row per repo once git was asked: two rows whose checkout or GitHub repo turned out the same are one repo (a
 * hand-edited or older saved list). The kept row is the user's pick over an agent's, then one with a checkout, then the
 * first; it stays where the first of them was.
 */
export function dedupeRows(rows: TargetRepo[], scopes: Scope[]): TargetRepo[] {
  const keysOf = (row: TargetRepo): string[] => [
    ...(row.target ? repoIdentity(row.target, scopes) : []),
    ...(row.dir ? [checkoutKey(row.dir)] : []),
    ...(row.host && row.repo ? [remoteKey(row.host, row.repo)] : []),
  ];
  const rank = (row: TargetRepo): number => (row.self ? 4 : 0) + (row.agent ? 0 : 2) + (row.dir ? 1 : 0);
  const kept: Array<{ row: TargetRepo; keys: Set<string> }> = [];
  for (const row of rows) {
    const keys = keysOf(row);
    const twin = kept.find((item) => keys.some((key) => item.keys.has(key)));
    if (!twin) {
      kept.push({ row, keys: new Set(keys) });
      continue;
    }
    for (const key of keys) twin.keys.add(key);
    if (rank(row) > rank(twin.row)) twin.row = row;
  }
  return kept.map((item) => item.row);
}

/**
 * The repos of a change for the panel, the prompts and the code checks, and the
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

  /** The checkouts of every repo any change of the store picked: where a cited file may be (the `code-file` route). */
  pickedRoots(scope: Scope): Array<{ name: string; scopeId: string | null; dir: string }> {
    const out: Array<{ name: string; scopeId: string | null; dir: string }> = [];
    for (const target of this.#deps.settings.allChangeRepos(scope.id)) {
      const known = scopeOfTarget(target, this.#deps.scopes());
      if (known && fs.existsSync(known.path)) out.push({ name: known.label || repoTargetName(target), scopeId: known.id, dir: known.path });
    }
    return out;
  }

  // ---------- a change's repos ----------

  /**
   * The repos a change targets right now: the ones picked for it (the user, or an agent through `openspec_repos`), one
   * entry per repo even when the saved list names one twice (a folder and its `host/owner/name`), the user's own first.
   */
  selected(scope: Scope, change: string): RepoTarget[] {
    const picked = this.#deps.settings.changeRepos(scope.id, change);
    if (picked.length < 2) return picked;
    const agent = new Set(this.#deps.settings.agentRepos(scope.id, change));
    return dedupeTargets(picked, this.#deps.scopes(), (target) => !agent.has(repoTargetKey(target)));
  }

  /** Whether two targets are the same repo (a folder and its `host/owner/name`, a worktree and its checkout). */
  sameRepo(a: RepoTarget, b: RepoTarget): boolean {
    return sameRepo(a, b, this.#deps.scopes());
  }

  /** The repos of a change that deploy on push (by target key): the store's own folder for a plain OpenSpec root. */
  deployTargets(scope: Scope, root: string, change: string): RepoTarget[] {
    const modes = this.#deps.settings.deployModes();
    const picked = scope.openspec?.storeId ? this.selected(scope, change) : [{ kind: 'folder' as const, path: scope.path }];
    return picked.filter((target) => modes[repoTargetKey(target)] === 'push');
  }

  /** Sets one repo target's deploy mode ('push' or 'manual'), then answers with the change's repos. */
  async setDeployMode(scope: Scope, root: string, change: ChangeRef, target: unknown, mode: unknown): Promise<ChangeRepos> {
    const parsed = repoTarget(target);
    if (!parsed) throw fail('Not a repo target (a folder path, or a host and owner/name).');
    if (mode !== 'push' && mode !== 'manual') throw fail('deployMode must be push or manual.');
    this.#deps.settings.setDeployMode(parsed, mode);
    return this.resolve(scope, root, change);
  }

  /** The manual deploy marks of one change, by repo target key. */
  manualDeploys(scope: Scope, change: string): Record<string, number> {
    return this.#deps.settings.manualDeploys(scope.id, change);
  }

  /** Remembers (or clears, with null) the manual-deploy workflow and inputs of one repo of a change. */
  async setDeployWorkflow(scope: Scope, root: string, change: ChangeRef, name: unknown, workflow: unknown, inputs: unknown): Promise<ChangeRepos> {
    const resolved = await this.resolve(scope, root, change, { prs: false });
    const row = resolved.repos.find((item) => item.name === name && item.target);
    if (!row?.target) throw fail('That repo is not one of this change\'s repos.');
    if (workflow === null || workflow === undefined || workflow === '') {
      this.#deps.settings.setDeployWorkflow(row.target, null);
      return this.resolve(scope, root, change);
    }
    if (typeof workflow !== 'string') throw fail('workflow must be the workflow\'s path or id.');
    const values: Record<string, string> = {};
    if (inputs && typeof inputs === 'object' && !Array.isArray(inputs)) {
      for (const [key, value] of Object.entries(inputs as Record<string, unknown>)) if (value !== undefined && value !== null) values[key] = String(value);
    }
    this.#deps.settings.setDeployWorkflow(row.target, { workflow, inputs: values });
    return this.resolve(scope, root, change);
  }

  /**
   * Marks (or unmarks) a repo of a change as manually deployed at its current branch head. Refused when the repo is not
   * in manual deploy mode, or the branch has no head commit to cover.
   */
  async setManualDeploy(scope: Scope, root: string, change: ChangeRef, target: unknown, deployed: unknown): Promise<ChangeRepos> {
    const parsed = repoTarget(target);
    if (!parsed) throw fail('Not a repo target (a folder path, or a host and owner/name).');
    if (typeof deployed !== 'boolean') throw fail('deployed must be true or false.');
    const resolved = await this.resolve(scope, root, change, { prs: false });
    const key = repoTargetKey(parsed);
    const row = resolved.repos.find((item) => item.target && repoTargetKey(item.target) === key);
    if (deployed) {
      if (!row) throw fail('That repo is not one of this change\'s repos.');
      if (row.deployMode !== 'manual') throw fail(row.deployMode === 'push'
        ? `${row.name} deploys on push: re-link its K8s env services instead of marking it deployed.`
        : `${row.name} has no deploy mode yet: pick Manual deploy before marking it deployed.`, 409);
      const headAt = row.headAt ?? null;
      if (!headAt) throw fail(`${row.name} has no pushed commit to mark as deployed: commit and push the branch first.`, 409);
      this.#deps.settings.setManualDeploy(scope.id, change.name, parsed, headAt, true);
    } else {
      this.#deps.settings.setManualDeploy(scope.id, change.name, parsed, null, false);
    }
    return this.resolve(scope, root, change);
  }

  /** Why a store's change cannot work yet, or null: nothing picked, or the store itself only. */
  needsRepos(scope: Scope, change: string): string | null {
    if (!scope.openspec?.storeId) return null;
    return this.selected(scope, change).length ? null : NO_REPOS_PICKED;
  }

  /**
   * Replaces a change's repos (an empty list forgets the choice), then answers with the change's state. An agent's
   * change adds what it names as agent picks and cannot drop the user's own picks: those stay in the list.
   */
  async updateChange(scope: Scope, root: string, change: ChangeRef, repos: unknown, by: 'user' | 'agent' = 'user'): Promise<ChangeRepos> {
    const scopes = this.#deps.scopes();
    let wanted = sanitizeRepoTargets(repos).map(canonicalTarget);
    const before = this.selected(scope, change.name);
    const beforeKeys = new Set(before.map(repoTargetKey));
    const agentBefore = new Set(this.#deps.settings.agentRepos(scope.id, change.name));
    if (by === 'agent') {
      // A repo the user picked stays theirs, under the name they gave it, however the agent names it.
      const users = before.filter((item) => !agentBefore.has(repoTargetKey(item)));
      const named = wanted.map((target) => users.find((item) => sameRepo(item, target, scopes)) ?? target);
      const namedKeys = new Set(named.map(repoTargetKey));
      wanted = [...users.filter((item) => !namedKeys.has(repoTargetKey(item))), ...named];
    }
    // One entry per repo: a folder and its `host/owner/name` (or a worktree and its checkout) are not two repos.
    wanted = dedupeTargets(wanted, scopes, (target) => beforeKeys.has(repoTargetKey(target)) && !agentBefore.has(repoTargetKey(target)));
    for (const target of wanted) if (!scopeOfTarget(target, this.#deps.scopes())) this.#deps.addScope(target);
    const keys = wanted.map(repoTargetKey);
    // The user's edit takes over the repos it keeps; an agent's keeps what was the user's and marks what it adds.
    const agentKeys = keys.filter((key) => (by === 'agent' ? agentBefore.has(key) || !beforeKeys.has(key) : agentBefore.has(key)));
    this.#deps.settings.setChangeRepos(scope.id, change.name, wanted, agentKeys);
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

  /** The worktrees howlness made for a change's code repos, as far as they exist. A checkout of the user's own is not one. */
  worktrees(scopeId: string, change: string): string[] {
    const dirs = this.#deps.settings.changeRepos(scopeId, change).flatMap((target) => {
      const known = scopeOfTarget(target, this.#deps.scopes());
      if (!known) return [];
      const place = changeWorktree((slug) => this.#deps.worktreePath(known, slug), known, change);
      return [place.fresh, place.legacy].filter(hasCheckout);
    });
    return [...new Set(dirs)];
  }

  #plan(target: RepoTarget, scope: Scope, root: string, storeKeys: Set<string> = new Set()): PlannedTarget {
    // The workspace's folder and the change's own checkout of it (homes.ts) are the same repo, and so is a pick that
    // names the store's own GitHub repo: it is the store's row, not a second column of it.
    const self = (target.kind === 'folder' && (samePath(target.path, root) || samePath(target.path, scope.path)))
      || repoIdentity(target, this.#deps.scopes()).some((key) => storeKeys.has(key));
    const known = self ? scope : scopeOfTarget(target, this.#deps.scopes());
    return { target, name: known?.label || repoTargetName(target), self, source: 'change', scope: known, note: null, suggest: known ? null : target };
  }

  #selfPlan(scope: Scope, root: string): PlannedTarget {
    return { target: { kind: 'folder', path: scope.path }, name: scope.label || path.basename(scope.path), self: true, source: 'self', scope, note: null, suggest: null };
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
      const place = changeWorktree((slug) => this.#deps.worktreePath(scope, slug), scope, change);
      base.worktree = place.fresh;
      const own = await checkoutState(scope.path);
      if (own.git && own.current === branch) {
        base.dir = scope.path;
      } else if (place.exists) {
        base.dir = place.dir;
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
      if (base.state === 'missing' && scope && base.worktree) base.prepareSteps = await prepareSteps(scope, base.worktree, branch);
    }
    // A folder scope has no GitHub repo of its own: the checkout's `origin` tells which one it belongs to. Read even
    // when PRs are skipped (deploy, code and tool callers ask with prs: false and still need the host and repo).
    if (!planned.self && base.dir && !(base.host && base.repo)) {
      const remote = await remoteRepoCached(base.dir);
      if (remote) { base.host = remote.host; base.repo = remote.repo; }
    }
    if (prs && !planned.self) base.pr = await prSafe(this.#deps, base.host, base.repo, branch);
    base.headAt = await headCommitAt(base.dir ?? scope?.path ?? (planned.target.kind === 'folder' ? planned.target.path : null), branch);
    return base;
  }

  /** The repos of a change, their branch state and pull requests. */
  async resolve(scope: Scope, root: string, change: ChangeRef, options: { prs?: boolean } = {}): Promise<ChangeRepos> {
    const prs = options.prs !== false;
    const single = !scope.openspec?.storeId;
    const picked = single ? [] : this.selected(scope, change.name);
    this.#adopt(picked);
    const { branch, source } = this.branchOf(change);
    const remote = await this.storeRemote(scope, root);
    const storeKeys = new Set([checkoutKey(root), checkoutKey(scope.path), ...(remote.host && remote.repo ? [remoteKey(remote.host, remote.repo)] : [])]);
    const planned = single
      ? [this.#selfPlan(scope, root)]
      : picked.map((target) => this.#plan(target, scope, root, storeKeys));
    const [rows, storeState] = await Promise.all([
      Promise.all(planned.map((target) => this.#row(target, branch, change.name, root, prs))),
      checkoutState(root),
    ]);
    const agentKeys = new Set(single ? [] : this.#deps.settings.agentRepos(scope.id, change.name));
    for (const target of rows) if (target.target && agentKeys.has(repoTargetKey(target.target))) target.agent = true;
    const repos = dedupeRows(rows, this.#deps.scopes());
    const storePr = prs ? await prSafe(this.#deps, remote.host, remote.repo, branch) : null;
    for (const target of repos) if (target.self) target.pr = storePr;
    const modes = this.#deps.settings.deployModes();
    const marks = this.#deps.settings.manualDeploys(scope.id, change.name);
    const workflows = this.#deps.settings.deployWorkflows();
    const linkedAt = this.#deps.linkedAt?.(scope.id, change.name) ?? null;
    for (const target of repos) {
      if (!target.target) continue;
      const key = repoTargetKey(target.target);
      const mode = modes[key] ?? null;
      target.deployMode = mode;
      target.deployWorkflow = workflows[key] ?? null;
      // A mark or a pending manual deploy only exists in manual mode: an unchosen repo stays neutral.
      const marked = mode === 'manual' ? marks[key] ?? null : null;
      target.manualDeployedAt = marked;
      target.manualDeployPending = mode === 'manual' && !!linkedAt && !!target.headAt && !!target.target
        && target.headAt > linkedAt + CHANGE_SLACK_MS
        && (!marked || target.headAt > marked + CHANGE_SLACK_MS);
    }
    const hasProposal = fs.existsSync(path.join(change.dir, 'proposal.md'));
    return {
      change: change.name,
      branch,
      branchSource: source,
      single,
      hasProposal,
      warning: !single && !picked.length && hasProposal ? NO_REPOS_WARNING : null,
      store: { current: storeState.current, host: remote.host, repo: remote.repo, pr: storePr },
      repos,
      missing: repos.filter((target) => target.state === 'missing').length,
    };
  }

  /** Creates the missing worktrees on the change's branch (cloning a repo scope on first use); `only` limits it to one repo by name. */
  async prepare(scope: Scope, root: string, change: ChangeRef, only?: string): Promise<PrepareReposResult> {
    const { branch } = this.branchOf(change);
    const single = !scope.openspec?.storeId;
    if (!single) this.#adopt(this.selected(scope, change.name));
    const all = single ? [this.#selfPlan(scope, root)] : this.selected(scope, change.name).map((target) => this.#plan(target, scope, root));
    const planned = only === undefined ? all : all.filter((target) => target.name === only);
    if (only !== undefined && !planned.length) throw fail(`No repo named "${only}" is in this change.`, 404);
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
        const place = changeWorktree((slug) => this.#deps.worktreePath(known, slug), known, change.name);
        const done = await ensureBranchWorktree(repoDir, place.dir, branch);
        results.push({ name: target.name, action: done.action, dir: done.dir, note: done.from ? `from ${done.from}` : null });
      } catch (error) {
        results.push({ name: target.name, action: 'failed', dir: null, note: error instanceof Error ? error.message : String(error) });
      }
    }
    return { repos: await this.resolve(scope, root, change, { prs: false }), results };
  }
}
