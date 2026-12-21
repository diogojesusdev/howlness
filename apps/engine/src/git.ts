import fs from 'node:fs';
import path from 'node:path';
import type { UncommittedFile } from '@howlness/protocol';
import { exec, git } from './exec.js';

export interface RepoStatus {
  branch: string | null;
  upstream: string | null;
  defaultBranch: string | null;
  ahead: number;
  behind: number;
  changed: number;
  detached: boolean;
  unpublished: boolean;
  error?: string;
}

const DEFAULT_NAMES = ['main', 'master'];
void DEFAULT_NAMES;

export async function detectDefaultBranch(dir: string): Promise<string | null> {
  const remote = await exec('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: dir });
  if (remote.code === 0 && remote.stdout.trim()) return remote.stdout.trim().replace(/^origin\//, '');
  const local = await exec('git', ['branch', '--list', 'main', 'master', '--format=%(refname:short)'], { cwd: dir });
  if (local.code === 0) {
    const first = local.stdout.split('\n').map((line) => line.trim()).find(Boolean);
    if (first) return first;
  }
  return null;
}

/**
 * How long an answer is reused. Every `repoStatus` is a git process, and a session asks for its folder's status on
 * every turn (the branch line at the top of the prompt) while the source control panel asks per checkout: with
 * several sessions streaming that was a burst of processes competing with the turns themselves. A couple of seconds
 * is invisible in a branch line and lets one answer serve every session in the folder.
 */
const STATUS_TTL_MS = 2000;
/** A repository's default branch changes when someone creates one by hand: a minute of staleness is plenty. */
const DEFAULT_BRANCH_TTL_MS = 60_000;
const STATUS_CACHE_LIMIT = 200;

interface CacheEntry<T> { at: number; value: Promise<T> }

const statusCache = new Map<string, CacheEntry<RepoStatus>>();
const defaultBranchCache = new Map<string, CacheEntry<string | null>>();
const remoteCache = new Map<string, CacheEntry<{ host: string; repo: string } | null>>();
/**
 * How long a folder's HEAD branch is reused. `summaries()` asks for the branch of every session on every state read
 * and every turn boundary, and each read walked up to the repository root with a synchronous `statSync` per level: at
 * 200-400 sessions that was 55-100 ms of the engine's event loop per state read. A branch that moved outside the app
 * is a couple of seconds late, which a branch line tolerates.
 */
const HEAD_BRANCH_TTL_MS = 2000;
const headBranchCache = new Map<string, { at: number; value: string | undefined }>();

/** Drops the oldest half when a cache grows past its limit, so a long-running engine cannot collect folders forever. */
function prune<T extends { at: number }>(map: Map<string, T>): void {
  if (map.size <= STATUS_CACHE_LIMIT) return;
  const entries = [...map.entries()].sort((a, b) => a[1].at - b[1].at);
  for (const [key] of entries.slice(0, Math.floor(entries.length / 2))) map.delete(key);
}

/**
 * One value per key, reused for `ttlMs`. The promise is what is kept, so callers that ask in the same tick share the
 * single git process instead of starting one each.
 */
function memo<T>(cache: Map<string, CacheEntry<T>>, ttlMs: number, key: string, read: () => Promise<T>): Promise<T> {
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < ttlMs) return cached.value;
  const value = read();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key);
  });
  prune(cache);
  return value;
}

/** `detectDefaultBranch` behind a short cache: it is asked for by anything that shows a repository's branch. */
export function detectDefaultBranchCached(dir: string): Promise<string | null> {
  return memo(defaultBranchCache, DEFAULT_BRANCH_TTL_MS, dir, () => detectDefaultBranch(dir));
}

/**
 * The checkout's branch, upstream, ahead/behind and uncommitted file count.
 *
 * `fresh` reads the disk now instead of reusing an answer up to `STATUS_TTL_MS` old: it is for a caller that has just
 * changed the checkout (a checkout, a merge, a landing) and would act on the answer. `defaultBranch` passes a known
 * answer (or null to skip the question); otherwise the cached detection fills it in.
 */
export function repoStatus(dir: string, options: { defaultBranch?: string | null; fresh?: boolean } = {}): Promise<RepoStatus> {
  const key = `${dir}\u0000${'defaultBranch' in options ? String(options.defaultBranch) : ''}`;
  if (options.fresh) return memo(statusCache, 0, key, () => readRepoStatus(dir, options.defaultBranch));
  return memo(statusCache, STATUS_TTL_MS, key, () => readRepoStatus(dir, options.defaultBranch));
}

/**
 * The branch a folder is on right now, read from `.git/HEAD` without starting git, so a summary can be built with it
 * on every publish. A linked worktree's `.git` is a file that points at its own git directory. `undefined` when `dir`
 * is not in a git checkout or HEAD cannot be read; a detached HEAD reads as `detached@<sha>`, like `repoStatus`.
 *
 * The answer is cached per folder for `HEAD_BRANCH_TTL_MS`, because `summaries()` reads it for every session. `fresh`
 * reads the disk now, for a caller that has just switched branch (an agentic hook comparing before and after).
 */
export function headBranchSync(dir: string, options: { fresh?: boolean } = {}): string | undefined {
  const key = path.resolve(dir);
  const now = Date.now();
  if (!options.fresh) {
    const cached = headBranchCache.get(key);
    if (cached && now - cached.at < HEAD_BRANCH_TTL_MS) return cached.value;
  }
  const value = readHeadBranch(key);
  headBranchCache.set(key, { at: now, value });
  prune(headBranchCache);
  return value;
}

/** Forgets a folder's cached HEAD branch after a checkout done outside the disk walk (a landing, a branch switch). */
export function invalidateHeadBranch(dir: string): void {
  headBranchCache.delete(path.resolve(dir));
}

function readHeadBranch(resolved: string): string | undefined {
  try {
    let current = resolved;
    for (;;) {
      const dotGit = path.join(current, '.git');
      const stat = fs.statSync(dotGit, { throwIfNoEntry: false });
      if (stat) {
        let gitDir = dotGit;
        if (stat.isFile()) {
          const pointer = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
          if (!pointer) return undefined;
          gitDir = path.resolve(current, pointer[1].trim());
        }
        const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
        const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
        if (ref) return ref[1];
        return /^[0-9a-f]{7,}$/i.test(head) ? `detached@${head.slice(0, 7)}` : undefined;
      }
      const parent = path.dirname(current);
      if (parent === current) return undefined;
      current = parent;
    }
  } catch {
    return undefined;
  }
}

async function readRepoStatus(dir: string, defaultBranch?: string | null): Promise<RepoStatus> {
  const empty: RepoStatus = {
    branch: null, upstream: null, defaultBranch: null, ahead: 0, behind: 0, changed: 0, detached: false, unpublished: false,
  };
  // One process for the branch, the upstream, ahead/behind and the changed files: it used to be four, one after the
  // other, on every turn of every session.
  const status = await exec('git', ['status', '--porcelain=v2', '--branch'], { cwd: dir });
  if (status.code !== 0) {
    const inside = await exec('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dir });
    if (inside.code !== 0 || inside.stdout.trim() !== 'true') return { ...empty, error: 'not a git repository' };
    return { ...empty, error: status.stderr.trim() || 'git status failed' };
  }
  const lines = status.stdout.split('\n');
  const field = (name: string): string => {
    const prefix = `# ${name} `;
    const line = lines.find((entry) => entry.startsWith(prefix));
    return line ? line.slice(prefix.length).trim() : '';
  };
  const head = field('branch.head');
  const changed = lines.filter((line) => line.trim().length > 0 && !line.startsWith('#')).length;
  if (!head || head === '(detached)') {
    // `--short` is the only thing the porcelain header does not carry, and a detached HEAD is rare.
    const sha = await exec('git', ['rev-parse', '--short', 'HEAD'], { cwd: dir });
    return { ...empty, detached: true, branch: sha.code === 0 ? `detached@${sha.stdout.trim()}` : null };
  }
  const upstream = field('branch.upstream') || null;
  const counts = /^# branch\.ab \+(\d+) -(\d+)$/m.exec(status.stdout);
  return {
    branch: head,
    upstream,
    defaultBranch: defaultBranch !== undefined ? defaultBranch ?? null : await detectDefaultBranchCached(dir),
    ahead: counts ? Number(counts[1]) || 0 : 0,
    behind: counts ? Number(counts[2]) || 0 : 0,
    changed,
    detached: false,
    unpublished: !upstream,
  };
}

export async function isClean(dir: string): Promise<boolean> {
  const status = await exec('git', ['status', '--porcelain'], { cwd: dir });
  return status.code === 0 && status.stdout.trim().length === 0;
}

/** Commits of HEAD that are on no `origin` branch; null when git cannot tell. */
export async function unpushedCount(dir: string): Promise<number | null> {
  const result = await exec('git', ['rev-list', '--count', 'HEAD', '--not', '--remotes=origin'], { cwd: dir });
  if (result.code !== 0) return null;
  const count = Number(result.stdout.trim());
  return Number.isFinite(count) ? count : null;
}

/**
 * Why a worktree cannot be removed without losing work (the legacy tool's rule): uncommitted
 * files, or commits that are on no remote branch. Null when removing it is safe.
 * An unpublished branch with no commits of its own is safe: everything is on the remote.
 */
export async function worktreeRemovalBlock(dir: string): Promise<string | null> {
  const status = await exec('git', ['status', '--porcelain'], { cwd: dir });
  if (status.code !== 0) return `Could not read the worktree: ${status.stderr.trim() || 'git status failed'}`;
  const files = status.stdout.split('\n').filter((line) => line.trim()).length;
  if (files > 0) return `The worktree has ${files} uncommitted file${files === 1 ? '' : 's'}: commit and push, or discard them first.`;
  const unpushed = await unpushedCount(dir);
  if (unpushed === null) return 'Could not check what is pushed.';
  if (unpushed > 0) {
    const branch = await exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir });
    const name = branch.code === 0 && branch.stdout.trim() !== 'HEAD' ? branch.stdout.trim() : 'them';
    return `${unpushed} commit${unpushed === 1 ? ' is' : 's are'} not on the remote: push ${name} first.`;
  }
  return null;
}

/** `host` and `owner/name` of a GitHub-style remote URL (https, ssh or scp form); null for anything else. */
export function parseRemoteUrl(url: string): { host: string; repo: string } | null {
  const text = String(url ?? '').trim();
  const match = /^(?:https?:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/|ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/|[^@/\s]+@([^:/\s]+):)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(text);
  if (!match) return null;
  const host = (match[1] ?? match[2] ?? match[3] ?? '').toLowerCase();
  return host ? { host, repo: match[4]! } : null;
}

/** Whether a parsed remote is the GitHub-style repository `host`/`repo`, ignoring case and a `.git` suffix. */
export function sameRemote(remote: { host: string; repo: string } | null | undefined, host: string, repo: string): boolean {
  if (!remote) return false;
  const norm = (value: string) => value.replace(/\.git$/i, '').toLowerCase();
  return remote.host.toLowerCase() === host.toLowerCase() && norm(remote.repo) === norm(repo);
}

/** The GitHub repository `origin` points at, for folders the app did not clone itself. */
export async function remoteRepo(dir: string): Promise<{ host: string; repo: string } | null> {
  const result = await exec('git', ['remote', 'get-url', 'origin'], { cwd: dir });
  return result.code === 0 ? parseRemoteUrl(result.stdout) : null;
}

/**
 * `remoteRepo` behind a cache of the same length as the default branch's: a remote URL is set once, and the source
 * control panel asks for every checkout it lists (one git process each, on every poll).
 */
export function remoteRepoCached(dir: string): Promise<{ host: string; repo: string } | null> {
  return memo(remoteCache, DEFAULT_BRANCH_TTL_MS, dir, () => remoteRepo(dir).catch(() => null));
}

export async function branchExists(dir: string, branch: string): Promise<boolean> {
  const local = await exec('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: dir });
  if (local.code === 0) return true;
  const remote = await exec('git', ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${branch}`], { cwd: dir });
  return remote.code === 0;
}

export async function fetchOrigin(dir: string, timeoutMs = 120_000): Promise<boolean> {
  const result = await exec('git', ['fetch', '--prune', 'origin'], { cwd: dir, timeoutMs });
  return result.code === 0;
}

/** How long a checkout's `origin` is left alone after a fetch attempt (success or failure). */
export const FETCH_INTERVAL_MS = 120_000;
/** An awaited fetch (the Source control tab opening, Refresh) gives up after this, so the status read goes on. */
export const FETCH_TIMEOUT_MS = 25_000;

interface OriginFetch { at: number; pending: Promise<void> | null }
const originFetches = new Map<string, OriginFetch>();

/** Runs the fetch itself: nothing to do for a checkout with no `origin`, and a failed fetch is ignored. */
async function runOriginFetch(dir: string): Promise<void> {
  const origin = await exec('git', ['remote', 'get-url', 'origin'], { cwd: dir });
  if (origin.code !== 0) return;
  await exec('git', ['fetch', '--prune', 'origin'], { cwd: dir, timeoutMs: FETCH_TIMEOUT_MS });
}

export interface OriginFetchOptions {
  /** Wait for the fetch (the Source control tab opening, Refresh) instead of firing it in the background. */
  now?: boolean;
  /** Test hooks: the throttle interval, the fetch itself and the clock. */
  intervalMs?: number;
  fetch?: (dir: string) => Promise<void>;
  nowMs?: () => number;
}

/**
 * Fetches `origin` for a checkout, throttled per folder: a background ask (the 10 s Source control poll) starts at most
 * one fetch every FETCH_INTERVAL_MS and returns at once; an explicit ask (`now`) waits for the fetch, bounded by
 * FETCH_TIMEOUT_MS. Callers share an in-flight fetch, a failed attempt still counts as the attempt so a broken remote
 * is not hammered, and nothing here throws.
 */
export function fetchOriginThrottled(dir: string, options: OriginFetchOptions = {}): Promise<void> {
  const key = path.resolve(dir);
  const now = (options.nowMs ?? Date.now)();
  const interval = options.intervalMs ?? FETCH_INTERVAL_MS;
  const existing = originFetches.get(key);
  if (existing?.pending) return options.now ? existing.pending : Promise.resolve();
  if (!options.now && existing && now - existing.at < interval) return Promise.resolve();
  const entry: OriginFetch = { at: now, pending: null };
  const fetch = options.fetch ?? runOriginFetch;
  entry.pending = fetch(key).catch(() => undefined).then(() => { entry.pending = null; });
  originFetches.set(key, entry);
  prune(originFetches);
  return options.now ? entry.pending : Promise.resolve();
}

/** Forgets every fetch attempt (tests). */
export function resetOriginFetches(): void {
  originFetches.clear();
}

/**
 * Install the pre-push guard in a clone. The hook refuses force pushes, branch
 * deletions and pushing any branch other than the one checked out in that
 * worktree. The default branch is not special: a checkout that has it checked
 * out may push it, which is how landing publishes main.
 */
export function installPushGuard(cloneDir: string): void {
  const gitDirResult = path.join(cloneDir, '.git');
  if (!fs.existsSync(gitDirResult)) return;
  const hooks = path.join(gitDirResult, 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  const hookPath = path.join(hooks, 'pre-push');
  const hook = [
    '#!/bin/sh',
    '# howlness push guard: worktree branch only, never forced, never deleted',
    'current=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)',
    'while read local_ref local_sha remote_ref remote_sha; do',
    '  case "$local_sha" in 0000000000000000000000000000000000000000*) echo "howlness: deleting branches is not allowed" >&2; exit 1;; esac',
    '  branch=$(printf "%s" "$remote_ref" | sed "s#^refs/heads/##")',
    '  if [ -n "$current" ] && [ "$branch" != "$current" ]; then',
    '    echo "howlness: only $current can be pushed from this worktree, not $branch" >&2; exit 1;',
    '  fi',
    '  if [ "$remote_sha" != "0000000000000000000000000000000000000000" ]; then',
    '    if ! git merge-base --is-ancestor "$remote_sha" "$local_sha"; then',
    '      echo "howlness: force pushes are not allowed" >&2; exit 1;',
    '    fi',
    '  fi',
    'done',
    'exit 0',
    '',
  ].join('\n');
  try {
    fs.writeFileSync(hookPath, hook, { mode: 0o755 });
  } catch {
    // git on Windows may need core.hooksPath; best effort only
  }
}

export async function cloneRepo({ host, repo, dir }: { host: string; repo: string; dir: string }): Promise<void> {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const url = `https://${host}/${repo}.git`;
  const result = await exec('git', ['clone', '--filter=blob:none', url, dir], { timeoutMs: 600_000 });
  if (result.code !== 0) throw new Error(`git clone failed: ${result.stderr.trim() || result.stdout.trim()}`);
  installPushGuard(dir);
}

export async function createWorktree({ cloneDir, worktreePath, branch, from, base, exists }: {
  cloneDir: string;
  worktreePath: string;
  branch: string;
  from?: string | null;
  /** Known base branch, to avoid another git discovery round. */
  base?: string | null;
  /** Known answer for "does the branch exist". */
  exists?: boolean;
}): Promise<void> {
  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
  const resolvedBase = base || from || (await detectDefaultBranch(cloneDir)) || 'main';
  const remoteBase = await exec('git', ['rev-parse', '--verify', '--quiet', `origin/${resolvedBase}`], { cwd: cloneDir });
  const startPoint = remoteBase.code === 0 ? `origin/${resolvedBase}` : resolvedBase;
  const branchExistsAlready = exists ?? await branchExists(cloneDir, branch);
  const args = branchExistsAlready
    ? ['worktree', 'add', worktreePath, branch]
    : ['worktree', 'add', '-b', branch, worktreePath, startPoint];
  const result = await exec('git', args, { cwd: cloneDir, timeoutMs: 120_000 });
  if (result.code !== 0) {
    // local branch may exist but not be checked out yet: try a plain checkout
    const retry = await exec('git', ['worktree', 'add', worktreePath, branch], { cwd: cloneDir, timeoutMs: 120_000 });
    if (retry.code !== 0) throw new Error(`git worktree add failed: ${result.stderr.trim() || retry.stderr.trim()}`);
  }
  installPushGuard(cloneDir);
}

export async function removeWorktree(cloneDir: string, worktreePath: string): Promise<void> {
  const result = await exec('git', ['worktree', 'remove', '--force', worktreePath], { cwd: cloneDir, timeoutMs: 60_000 });
  if (result.code !== 0) {
    const prune = await exec('git', ['worktree', 'prune'], { cwd: cloneDir });
    if (prune.code !== 0) throw new Error(result.stderr.trim() || 'could not remove the worktree');
  }
  await exec('git', ['worktree', 'prune'], { cwd: cloneDir });
}

export interface DiffStat {
  path: string;
  added: number;
  removed: number;
  patch: string;
}

export async function diff(dir: string, base?: string | null, staged = false): Promise<DiffStat[]> {
  const args = ['diff', '--numstat', '--no-color'];
  if (base) args.push(base);
  else if (staged) args.push('--cached');
  const stat = await exec('git', args, { cwd: dir });
  if (stat.code !== 0) return [];
  const files: DiffStat[] = [];
  for (const line of stat.stdout.split('\n')) {
    if (!line.trim()) continue;
    const [added, removed, ...rest] = line.split('\t');
    const file = rest.join('\t');
    if (!file) continue;
    const patchArgs = ['diff', '--no-color', '--unified=3'];
    if (base) patchArgs.push(base);
    else if (staged) patchArgs.push('--cached');
    patchArgs.push('--', file);
    const patch = await exec('git', patchArgs, { cwd: dir });
    files.push({
      path: file,
      added: Number(added) || 0,
      removed: Number(removed) || 0,
      patch: patch.stdout,
    });
  }
  return files;
}

export interface BranchChange {
  path: string;
  status: 'M' | 'A' | 'D';
}

/**
 * What the checked-out branch changed against its base: the merge-base with the default branch (the remote one
 * when it exists), the working tree included. `base` is null without a default branch to compare to.
 */
async function branchBase(dir: string): Promise<{ mergeBase: string; label: string } | null> {
  const def = await detectDefaultBranch(dir);
  if (!def) return null;
  for (const ref of [`origin/${def}`, def]) {
    const found = await exec('git', ['merge-base', 'HEAD', ref], { cwd: dir });
    if (found.code === 0 && found.stdout.trim()) return { mergeBase: found.stdout.trim(), label: ref };
  }
  return null;
}

export async function branchChanges(dir: string): Promise<{ base: string | null; files: BranchChange[] }> {
  const found = await branchBase(dir);
  if (!found) return { base: null, files: [] };
  const { mergeBase, label } = found;
  const named = await exec('git', ['diff', '--name-status', '--no-renames', '--no-color', '-z', mergeBase], { cwd: dir });
  const files = new Map<string, BranchChange>();
  if (named.code === 0) {
    const parts = named.stdout.split('\0');
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const letter = parts[i]!.trim()[0];
      const path = parts[i + 1]!;
      if (path && (letter === 'M' || letter === 'A' || letter === 'D')) files.set(path, { path, status: letter });
    }
  }
  const untracked = await exec('git', ['ls-files', '--others', '--exclude-standard', '-z'], { cwd: dir });
  if (untracked.code === 0) for (const path of untracked.stdout.split('\0')) if (path) files.set(path, { path, status: 'A' });
  return { base: label, files: [...files.values()] };
}

/** Uncommitted files of a checkout (staged, unstaged and untracked) with their line counts against HEAD. */
export async function uncommittedFiles(dir: string): Promise<UncommittedFile[]> {
  const status = await exec('git', ['status', '--porcelain=v1', '-z', '-uall'], { cwd: dir });
  if (status.code !== 0) return [];
  const counts = new Map<string, { added: number | null; removed: number | null }>();
  const stat = await exec('git', ['diff', '--numstat', '--no-renames', '-z', 'HEAD'], { cwd: dir });
  if (stat.code === 0) {
    for (const entry of stat.stdout.split('\0')) {
      const [added, removed, ...rest] = entry.split('\t');
      const file = rest.join('\t');
      if (file) counts.set(file, added === '-' ? { added: null, removed: null } : { added: Number(added) || 0, removed: Number(removed) || 0 });
    }
  }
  const files: UncommittedFile[] = [];
  const parts = status.stdout.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!;
    if (entry.length < 4) continue;
    const x = entry[0]!;
    const y = entry[1]!;
    const file = entry.slice(3);
    if (x === 'R' || x === 'C') i++; // the next field is the rename's source
    const untracked = x === '?';
    const deleted = x === 'D' || y === 'D';
    const added = untracked || x === 'A' || x === 'R' || x === 'C';
    let counted = counts.get(file) ?? null;
    if (!counted && untracked) {
      try {
        const text = fs.readFileSync(path.join(dir, file), 'utf8');
        counted = text.includes('\0') ? { added: null, removed: null } : { added: text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0, removed: 0 };
      } catch {
        counted = null;
      }
    }
    files.push({
      path: file,
      status: deleted ? 'D' : added ? 'A' : 'M',
      untracked,
      staged: !untracked && x !== ' ',
      added: counted?.added ?? 0,
      removed: counted?.removed ?? 0,
    });
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export interface DiscardOutcome {
  /** The uncommitted paths that were thrown away (as they were listed). */
  discarded: string[];
  /** Untracked entries left alone because they are another repository (a nested `.git`), not files of this checkout. */
  skipped: string[];
}

/** One `git status --porcelain=v1 -z -uall` entry: the index and worktree codes, the path, and a rename's source. */
interface StatusEntry {
  x: string;
  y: string;
  path: string;
  from?: string;
}

async function statusEntries(dir: string): Promise<StatusEntry[]> {
  const status = await exec('git', ['status', '--porcelain=v1', '-z', '-uall'], { cwd: dir });
  if (status.code !== 0) return [];
  const parts = status.stdout.split('\0');
  const entries: StatusEntry[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i]!;
    if (entry.length < 4) continue;
    const x = entry[0]!;
    const y = entry[1]!;
    const file = entry.slice(3);
    const from = x === 'R' || x === 'C' || y === 'R' || y === 'C' ? parts[(i += 1)] : undefined;
    entries.push({ x, y, path: file, ...(from ? { from } : {}) });
  }
  return entries;
}

/**
 * Throws away the uncommitted changes of `paths`, or every uncommitted change of the checkout when `paths` is null.
 * Files tracked by HEAD go back to HEAD the way `git restore --staged --worktree --source=HEAD` does it, which covers
 * a staged or unstaged edit, a deletion and both sides of a rename; a staged-new file becomes untracked and is deleted;
 * an untracked file is deleted exactly where the status listed it. It never runs `git clean`: ignored files stay, and an
 * untracked entry that ends in `/` (a nested repository) is skipped and named in `skipped`. Git's own refusal comes back
 * as an error with status 409; a path that is not an uncommitted change of this checkout throws with status 400.
 */
export async function discardChanges(dir: string, paths: string[] | null): Promise<DiscardOutcome> {
  const entries = await statusEntries(dir);
  const selected: StatusEntry[] = [];
  if (paths === null) selected.push(...entries);
  else {
    for (const wanted of paths) {
      const entry = entries.find((item) => item.path === wanted || item.from === wanted);
      if (!entry) throw Object.assign(new Error(`not an uncommitted change of this checkout: ${wanted}`), { status: 400 });
      if (!selected.includes(entry)) selected.push(entry);
    }
  }
  const restore: string[] = [];
  const remove: string[] = [];
  const discarded: string[] = [];
  const skipped: string[] = [];
  for (const entry of selected) {
    if (entry.x === '?') {
      // A trailing slash is a nested repository (git never lists a plain untracked directory file by file under -uall).
      if (entry.path.endsWith('/')) {
        skipped.push(entry.path);
        continue;
      }
      remove.push(entry.path);
      discarded.push(entry.path);
      continue;
    }
    restore.push(entry.path);
    if (entry.from) restore.push(entry.from);
    discarded.push(entry.path);
  }
  const head = await exec('git', ['rev-parse', '--verify', '-q', 'HEAD'], { cwd: dir });
  if (restore.length > 0) {
    if (head.code === 0) {
      const result = await exec('git', ['restore', '--staged', '--worktree', '--source=HEAD', '--', ...restore], { cwd: dir });
      if (result.code !== 0) throw Object.assign(new Error(result.stderr.trim() || 'git could not discard the changes'), { status: 409 });
    } else {
      // No commit yet: nothing to restore from. Everything staged goes back to untracked, and the files are deleted.
      const result = await exec('git', ['rm', '-q', '--cached', '--ignore-unmatch', '--', ...restore], { cwd: dir });
      if (result.code !== 0) throw Object.assign(new Error(result.stderr.trim() || 'git could not discard the changes'), { status: 409 });
      remove.push(...restore);
    }
  }
  for (const file of remove) {
    const target = path.join(dir, file);
    const inside = path.relative(path.resolve(dir), path.resolve(target));
    if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) {
      throw Object.assign(new Error(`path must be inside the checkout: ${file}`), { status: 400 });
    }
    await fs.promises.rm(target, { recursive: true, force: true });
  }
  return { discarded, skipped };
}

export interface FileDiff {
  mode: 'head' | 'base';
  /** What the working tree is compared with: `HEAD`, or the base ref's name. */
  against: string | null;
  status: 'added' | 'deleted' | 'modified' | 'unchanged';
  patch: string;
}

/** One file's patch: the working tree against HEAD (`head`) or against the merge-base with the default branch (`base`). */
export async function fileDiff(dir: string, file: string, mode: 'head' | 'base'): Promise<FileDiff> {
  let ref = 'HEAD';
  let against: string | null = 'HEAD';
  if (mode === 'base') {
    const found = await branchBase(dir);
    if (!found) return { mode, against: null, status: 'unchanged', patch: '' };
    ref = found.mergeBase;
    against = found.label;
  }
  const tracked = await exec('git', ['cat-file', '-e', `${ref}:${file}`], { cwd: dir });
  const existed = tracked.code === 0;
  const exists = fs.existsSync(path.join(dir, file));
  if (!existed && !exists) return { mode, against, status: 'unchanged', patch: '' };
  let patch = '';
  if (!existed) {
    // Not in the base: the whole file is new. `--no-index` against the null device prints it as an added file.
    const out = await exec('git', ['diff', '--no-color', '--no-index', '--unified=3', '--', process.platform === 'win32' ? 'NUL' : '/dev/null', file], { cwd: dir });
    patch = out.stdout;
  } else {
    const out = await exec('git', ['diff', '--no-color', '--unified=3', ref, '--', file], { cwd: dir });
    patch = out.stdout;
  }
  const status = !existed ? 'added' : !exists ? 'deleted' : patch.trim() ? 'modified' : 'unchanged';
  return { mode, against, status, patch };
}

/** Local branch names, newest commit first; empty when `dir` is not a repository. */
export async function listBranches(dir: string): Promise<string[]> {
  try {
    const out = await git(dir, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin']);
    const names = out.split('\n').map((line) => line.trim()).filter((name) => name && name !== 'origin' && !name.endsWith('/HEAD'));
    return [...new Set(names.map((name) => name.replace(/^origin\//, '')))];
  } catch {
    return [];
  }
}

export interface CheckoutBranch {
  name: string;
  current: boolean;
  remoteOnly: boolean;
}

/** Every branch a checkout can switch to: local ones, then those only on `origin`, newest commit first. */
export async function checkoutBranches(dir: string): Promise<CheckoutBranch[]> {
  let out: string;
  try {
    out = await git(dir, ['for-each-ref', '--sort=-committerdate', '--format=%(HEAD)|%(refname)', 'refs/heads', 'refs/remotes/origin']);
  } catch {
    return [];
  }
  const local = new Map<string, boolean>();
  const remote: string[] = [];
  for (const line of out.split('\n')) {
    // `git()` trims its output, which can eat the blank %(HEAD) of the first line.
    const bar = line.indexOf('|');
    const head = bar < 0 ? '' : line.slice(0, bar).trim();
    const ref = line.slice(bar + 1).trim();
    if (!ref) continue;
    if (ref.startsWith('refs/heads/')) local.set(ref.slice('refs/heads/'.length), head === '*');
    else if (ref.startsWith('refs/remotes/origin/') && !ref.endsWith('/HEAD')) remote.push(ref.slice('refs/remotes/origin/'.length));
  }
  return [
    ...[...local].map(([name, current]) => ({ name, current, remoteOnly: false })),
    ...[...new Set(remote)].filter((name) => !local.has(name)).map((name) => ({ name, current: false, remoteOnly: true })),
  ];
}

/** `invalid`: the request itself was wrong (no such branch), not something in the checkout that git objected to. */
export type SwitchResult = { ok: true } | { ok: false; error: string; invalid?: boolean };

/** Switches a checkout to `branch` (a branch only on `origin` gets a local tracking branch); never forces. */
export async function switchBranch(dir: string, branch: string): Promise<SwitchResult> {
  const valid = await exec('git', ['check-ref-format', '--branch', branch], { cwd: dir, timeoutMs: 10_000 });
  if (valid.code !== 0) return { ok: false, error: `"${branch}" is not a valid branch name.`, invalid: true };
  const branches = await checkoutBranches(dir);
  const target = branches.find((item) => item.name === branch);
  if (!target) return { ok: false, error: `There is no branch "${branch}" in this checkout.`, invalid: true };
  const args = target.remoteOnly ? ['switch', '--track', `origin/${branch}`] : ['switch', branch];
  const result = await exec('git', args, { cwd: dir, timeoutMs: 60_000 });
  if (result.code === 0) return { ok: true };
  return { ok: false, error: (result.stderr.trim() || result.stdout.trim() || `git exited with ${result.code}`).slice(0, 4000) };
}

export interface CommitSummary {
  hash: string;
  subject: string;
  author: string;
  date: string;
}

const COMMIT_FORMAT = '%H%x1f%s%x1f%an%x1f%cs';

function commitOf(line: string): CommitSummary | null {
  const [hash, subject, author, date] = line.split('\x1f');
  return hash && /^[0-9a-f]{7,40}$/.test(hash) ? { hash, subject: subject ?? '', author: author ?? '', date: date ?? '' } : null;
}

/** The newest commits of the checked-out branch. */
export async function recentCommits(dir: string, limit = 40): Promise<CommitSummary[]> {
  try {
    const out = await git(dir, ['log', `-${Math.max(1, Math.min(200, limit))}`, `--format=${COMMIT_FORMAT}`]);
    return out.split('\n').map(commitOf).filter((commit): commit is CommitSummary => commit !== null);
  } catch {
    return [];
  }
}

/** One commit by (a prefix of) its hash, or null when there is none. */
export async function commitInfo(dir: string, hash: string): Promise<CommitSummary | null> {
  if (!/^[0-9a-f]{7,40}$/i.test(hash)) return null;
  try {
    const out = await git(dir, ['log', '-1', `--format=${COMMIT_FORMAT}`, `${hash}^{commit}`]);
    return commitOf(out.trim());
  } catch {
    return null;
  }
}
