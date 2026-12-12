import fs from 'node:fs';
import path from 'node:path';
import { exec } from './exec.js';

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

export async function repoStatus(dir: string, options: { defaultBranch?: string | null } = {}): Promise<RepoStatus> {
  const empty: RepoStatus = {
    branch: null, upstream: null, defaultBranch: null, ahead: 0, behind: 0, changed: 0, detached: false, unpublished: false,
  };
  if (!fs.existsSync(path.join(dir, '.git')) && !fs.existsSync(path.join(dir, 'HEAD'))) {
    const inside = await exec('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dir });
    if (inside.code !== 0 || inside.stdout.trim() !== 'true') return { ...empty, error: 'not a git repository' };
  }
  const branchResult = await exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir });
  const branch = branchResult.code === 0 ? branchResult.stdout.trim() : null;
  if (!branch || branch === 'HEAD') {
    const sha = await exec('git', ['rev-parse', '--short', 'HEAD'], { cwd: dir });
    return { ...empty, detached: true, branch: sha.code === 0 ? `detached@${sha.stdout.trim()}` : null };
  }
  const upstreamResult = await exec('git', ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { cwd: dir });
  const upstream = upstreamResult.code === 0 ? upstreamResult.stdout.trim() : null;
  let ahead = 0;
  let behind = 0;
  if (upstream) {
    const counts = await exec('git', ['rev-list', '--left-right', '--count', '@{u}...HEAD'], { cwd: dir });
    if (counts.code === 0) {
      const [behindText, aheadText] = counts.stdout.trim().split(/\s+/);
      behind = Number(behindText) || 0;
      ahead = Number(aheadText) || 0;
    }
  }
  const statusResult = await exec('git', ['status', '--porcelain'], { cwd: dir });
  const changed = statusResult.code === 0
    ? statusResult.stdout.split('\n').filter((line) => line.trim().length > 0).length
    : 0;
  return {
    branch,
    upstream,
    defaultBranch: 'defaultBranch' in options ? options.defaultBranch ?? null : await detectDefaultBranch(dir),
    ahead,
    behind,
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
 * Why a worktree cannot be removed without losing work (MAI's rule): uncommitted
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

/** The GitHub repository `origin` points at, for folders the app did not clone itself. */
export async function remoteRepo(dir: string): Promise<{ host: string; repo: string } | null> {
  const result = await exec('git', ['remote', 'get-url', 'origin'], { cwd: dir });
  return result.code === 0 ? parseRemoteUrl(result.stdout) : null;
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
