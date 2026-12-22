import fs from 'node:fs';
import path from 'node:path';
import type { ApproachDiffStat, ApproachEvalResult } from '@howlness/protocol';
import { exec } from './exec.js';
import { forThisComputer } from './platform-command.js';
import { removeWorktree } from './git.js';

/**
 * Git and shell plumbing for the worktree-backed orchestration patterns (`best-of-n`, `parallel-lanes`): check a
 * clean base, cut an isolated worktree per attempt/lane from the recorded base commit, capture its diff including
 * untracked files, run a deterministic eval command, sanity-check and apply patches to the base working tree, and
 * remove worktrees/branches. The orchestration policy (guards, winner choice, lane integration) lives in
 * `approach-runs.ts`; keeping the git plumbing here makes both unit-testable against real temp repositories.
 */

export type WorktreeBaseCheck = { ok: true; head: string } | { ok: false; error: string };
export type PatchApply = { ok: true } | { ok: false; error: string };
export interface CapturedDiff {
  patch: string;
  stat: ApproachDiffStat;
}

const MAX_EVAL_OUTPUT = 1500;

function firstLine(value: string, max = 300): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function errorText(result: { stderr: string; stdout: string; code: number }): string {
  return firstLine(result.stderr || result.stdout || `exit ${result.code}`, 400) || `exit ${result.code}`;
}

/** A clean git working tree with a commit to start from; refuses early with a plain message otherwise. */
export async function checkWorktreeBase(baseDir: string): Promise<WorktreeBaseCheck> {
  const dir = path.resolve(String(baseDir ?? ''));
  if (!dir || !fs.existsSync(dir)) return { ok: false, error: 'the working folder does not exist' };
  const inside = await exec('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dir, timeoutMs: 15_000 });
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
    return { ok: false, error: 'this pattern needs a git repository: the session working folder is not inside one' };
  }
  const head = await exec('git', ['rev-parse', '--verify', 'HEAD'], { cwd: dir, timeoutMs: 15_000 });
  if (head.code !== 0 || !head.stdout.trim()) {
    return { ok: false, error: 'this pattern needs a git repository with at least one commit (no HEAD yet)' };
  }
  const status = await exec('git', ['status', '--porcelain=v1', '-uall'], { cwd: dir, timeoutMs: 30_000 });
  if (status.code !== 0) return { ok: false, error: `could not read the git status: ${errorText(status)}` };
  if (status.stdout.trim()) {
    return { ok: false, error: 'the working tree must be clean before this pattern runs (commit, stash or discard uncommitted changes first)' };
  }
  return { ok: true, head: head.stdout.trim() };
}

/** Whether the base working tree is still clean and on the same commit the run started from. */
export async function checkBaseUnchanged(baseDir: string, baseCommit: string): Promise<PatchApply> {
  const head = await exec('git', ['rev-parse', '--verify', 'HEAD'], { cwd: baseDir, timeoutMs: 15_000 });
  if (head.code !== 0) return { ok: false, error: `could not read the base HEAD: ${errorText(head)}` };
  const current = head.stdout.trim();
  if (current !== baseCommit) {
    return { ok: false, error: `the base HEAD moved from ${baseCommit.slice(0, 10)} to ${current.slice(0, 10)} while the run was working` };
  }
  const status = await exec('git', ['status', '--porcelain=v1', '-uall'], { cwd: baseDir, timeoutMs: 30_000 });
  if (status.code !== 0) return { ok: false, error: `could not read the base git status: ${errorText(status)}` };
  if (status.stdout.trim()) return { ok: false, error: 'the base working tree gained uncommitted changes while the run was working' };
  return { ok: true };
}

export function worktreeSlug(value: string): string {
  const slug = String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36);
  return slug || 'work';
}

export interface RunWorktree {
  worktree: string;
  branch: string;
}

/** Cut a fresh worktree at `baseCommit` on its own branch under the run's worktrees root. */
export async function createRunWorktree({ baseDir, worktreesRoot, runId, id, label, baseCommit }: {
  baseDir: string;
  worktreesRoot: string;
  runId: string;
  /** Stable attempt/lane id (`attempt-1`, `lane-2`): keeps paths and branches unique even if labels collide. */
  id: string;
  label: string;
  baseCommit: string;
}): Promise<{ ok: true; worktree: RunWorktree } | { ok: false; error: string }> {
  const slug = `${worktreeSlug(id)}-${worktreeSlug(label)}`;
  const runSlug = worktreeSlug(runId).slice(0, 24);
  const branch = `howl/run-${runSlug}-${slug}`;
  const worktreePath = path.join(worktreesRoot, slug);
  try {
    fs.mkdirSync(worktreesRoot, { recursive: true });
    if (fs.existsSync(worktreePath)) fs.rmSync(worktreePath, { recursive: true, force: true });
    // `git worktree add` from the session folder works whether that folder is the repo itself or a linked worktree.
    const added = await exec('git', ['worktree', 'add', '-q', '-b', branch, worktreePath, baseCommit], { cwd: baseDir, timeoutMs: 120_000 });
    if (added.code !== 0) return { ok: false, error: `git worktree add failed: ${errorText(added)}` };
    return { ok: true, worktree: { worktree: worktreePath, branch } };
  } catch (error) {
    try {
      if (fs.existsSync(worktreePath)) fs.rmSync(worktreePath, { recursive: true, force: true });
    } catch {
      // best effort
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Remove a run worktree and its branch; best effort on each step, reporting the first failure. */
export async function removeRunWorktree(baseDir: string, worktree: { worktree: string; branch: string }): Promise<PatchApply> {
  let error: string | undefined;
  try {
    await removeWorktree(baseDir, worktree.worktree);
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  try {
    const removed = await exec('git', ['branch', '-D', worktree.branch], { cwd: baseDir, timeoutMs: 30_000 });
    if (removed.code !== 0 && !error) error = errorText(removed);
  } catch (caught) {
    if (!error) error = caught instanceof Error ? caught.message : String(caught);
  }
  try {
    if (fs.existsSync(worktree.worktree)) fs.rmSync(worktree.worktree, { recursive: true, force: true });
    await exec('git', ['worktree', 'prune'], { cwd: baseDir, timeoutMs: 30_000 });
  } catch {
    // best effort
  }
  return error ? { ok: false, error } : { ok: true };
}

/** Remove the run's own worktrees folder once its worktrees are gone (never the shared worktrees root). */
export function removeRunRoot(worktreesRoot: string): void {
  try {
    fs.rmSync(worktreesRoot, { recursive: true, force: true });
  } catch {
    // best effort
  }
}

/**
 * Capture a worktree's changes against `baseCommit`, including uncommitted edits, commits made in the worktree and
 * untracked files. `git add -A -N` records intent-to-add for untracked files so `git diff` includes them without
 * staging their content.
 */
export async function captureWorktreeDiff(dir: string, baseCommit: string): Promise<{ ok: true; diff: CapturedDiff } | { ok: false; error: string }> {
  const added = await exec('git', ['add', '-A', '-N'], { cwd: dir, timeoutMs: 60_000 });
  if (added.code !== 0) return { ok: false, error: `could not read the worktree changes: ${errorText(added)}` };
  const patch = await exec('git', ['diff', '--binary', '--no-color', baseCommit], { cwd: dir, timeoutMs: 60_000 });
  if (patch.code !== 0) return { ok: false, error: `could not build the worktree patch: ${errorText(patch)}` };
  const stat = await exec('git', ['diff', '--numstat', '--no-renames', baseCommit], { cwd: dir, timeoutMs: 60_000 });
  if (stat.code !== 0) return { ok: false, error: `could not read the worktree diff stat: ${errorText(stat)}` };
  const files: ApproachDiffStat['files'] = [];
  let totalAdded = 0;
  let totalRemoved = 0;
  for (const line of stat.stdout.split('\n')) {
    if (!line.trim()) continue;
    const [addedRaw, removedRaw, ...rest] = line.split('\t');
    const file = rest.join('\t').trim();
    if (!file) continue;
    const fileAdded = addedRaw === '-' ? 0 : Number(addedRaw) || 0;
    const fileRemoved = removedRaw === '-' ? 0 : Number(removedRaw) || 0;
    files.push({ path: file, added: fileAdded, removed: fileRemoved });
    totalAdded += fileAdded;
    totalRemoved += fileRemoved;
  }
  return { ok: true, diff: { patch: patch.stdout, stat: { added: totalAdded, removed: totalRemoved, files } } };
}

/** Apply one binary-safe patch to the base working tree (uncommitted; nothing is staged or committed). */
export async function applyPatchToBase(baseDir: string, patch: string): Promise<PatchApply> {
  if (!patch.trim()) return { ok: true };
  const applied = await exec('git', ['apply', '--binary', '--whitespace=nowarn', '-'], { cwd: baseDir, input: patch, timeoutMs: 60_000 });
  if (applied.code !== 0) return { ok: false, error: errorText(applied) };
  return { ok: true };
}

export interface LanePatch {
  label: string;
  patch: string;
}

export type IntegrateResult =
  | { ok: true; patch: string; stat: ApproachDiffStat }
  | { ok: false; error: string };

/**
 * Check that every lane patch applies cleanly together on the unchanged base by applying them sequentially in a
 * temporary detached worktree, then return the combined diff against the base commit.
 */
export async function integrateLanePatches({ baseDir, worktreesRoot, baseCommit, patches }: {
  baseDir: string;
  worktreesRoot: string;
  baseCommit: string;
  patches: LanePatch[];
}): Promise<IntegrateResult> {
  const temp = path.join(worktreesRoot, '__integrate');
  try {
    fs.mkdirSync(worktreesRoot, { recursive: true });
    if (fs.existsSync(temp)) fs.rmSync(temp, { recursive: true, force: true });
  } catch (error) {
    return { ok: false, error: `could not prepare the integration worktree: ${error instanceof Error ? error.message : String(error)}` };
  }
  const added = await exec('git', ['worktree', 'add', '--detach', temp, baseCommit], { cwd: baseDir, timeoutMs: 120_000 });
  if (added.code !== 0) return { ok: false, error: `could not create the integration worktree: ${errorText(added)}` };
  try {
    for (const lane of patches) {
      if (!lane.patch.trim()) continue;
      const applied = await exec('git', ['apply', '--binary', '--whitespace=nowarn', '-'], { cwd: temp, input: lane.patch, timeoutMs: 60_000 });
      if (applied.code !== 0) {
        return { ok: false, error: `lane "${lane.label}" conflicts with another lane: ${errorText(applied)}` };
      }
    }
    const captured = await captureWorktreeDiff(temp, baseCommit);
    if (!captured.ok) return { ok: false, error: captured.error };
    return { ok: true, patch: captured.diff.patch, stat: captured.diff.stat };
  } finally {
    try {
      await removeWorktree(baseDir, temp);
    } catch {
      try {
        fs.rmSync(temp, { recursive: true, force: true });
        await exec('git', ['worktree', 'prune'], { cwd: baseDir, timeoutMs: 30_000 });
      } catch {
        // best effort
      }
    }
  }
}

/** Run a deterministic eval command in the attempt worktree; exit 0 passes, timeout/error is an unreliable result. */
export async function runEvalCommand(command: string, cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<ApproachEvalResult> {
  const started = Date.now();
  const local = forThisComputer(command);
  if ('problem' in local) return { command, status: 'error', durationMs: 0, output: local.problem };
  const result = process.platform === 'win32'
    ? await exec(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${command}"`], {
      cwd, timeoutMs, signal, windowsVerbatimArguments: true,
    })
    : await exec('/bin/sh', ['-c', local.command], { cwd, timeoutMs, signal });
  const durationMs = Math.max(0, Date.now() - started);
  const raw = [result.stdout, result.stderr].filter((part) => part && part.trim()).join('\n').trim();
  const output = raw.length > MAX_EVAL_OUTPUT ? `${raw.slice(0, MAX_EVAL_OUTPUT - 1)}…` : raw;
  const stopped = signal?.aborted === true;
  const timedOut = !stopped && result.killed === true;
  let status: ApproachEvalResult['status'];
  if (stopped) status = 'stopped';
  else if (timedOut) status = 'timeout';
  else if (result.code === 0) status = 'passed';
  else if (result.code < 0) status = 'error';
  else status = 'failed';
  const exitCode = result.code >= 0 ? result.code : undefined;
  return {
    command,
    status,
    ...(exitCode !== undefined ? { exitCode } : {}),
    ...(timedOut ? { timedOut: true } : {}),
    durationMs,
    ...(output ? { output } : {}),
  };
}
