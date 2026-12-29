import fs from 'node:fs';
import path from 'node:path';
import type { ChangeReviewRun, CheckRun, CheckState, CodeChange, SessionSummary } from '@howlness/protocol';
import { exec } from '../../exec.js';
import { actionEnabled, actionWaitText, STAGES, stageByName, stageFinished, stageItemsOf, stageRuns, visibleStages, type StageChange, type StageDef } from './stages.js';

/**
 * The code checks of a change (the stages flagged `check`: E2E Validation, Code review, Code security and Code quality,
 * and custom check stages) and whether each is still true: `never` run, `fresh`, or `stale` when the code changed
 * after the check last finished. Since ADR-0088 the picked checks run side by side in one Checks session, each as a
 * read-only sub-agent; every check keeps a run record (`codeState.ts`) with when it ended, its status and its counts.
 *
 * "The code" is a folder outside its `openspec/`: the newest of the last
 * commit that touched it and the mtime of its uncommitted files. The runner
 * reads one per target repo of the change (Phase 4.3, `repos.ts`).
 */

/** A check's own last writes land a moment after its session went idle; they do not make it stale. */
export const CHANGE_SLACK_MS = 5000;
/** The planning files are not code: ticking a task must not make a code review stale. */
export const EXCLUDED_DIR = 'openspec';
const MAX_FILES = 5000;
const GIT_TIMEOUT_MS = 15_000;

/** The check names, in stage order. */
export const checkNames = (stages: StageDef[] = visibleStages()): string[] => stages.filter((stage) => stage.check).map((stage) => stage.name);
export const CODE_CHECKS: string[] = checkNames();

/**
 * The finished sessions a new run of a stage supersedes: same change, that stage, the same subject, not archived
 * already. Every stage follows it, not only the code checks: a newest run is always kept, and a run is only superseded
 * by a newer start of its own stage and subject, never by finishing. The subject keeps two runs of one stage that are
 * different things apart (a Runbook for one repo on the Local env is not replaced by a Runbook for another repo or the
 * K8s env); a stage that runs once per change has none (''). A session that is running or waiting for the user is left
 * alone (the engine refuses the start instead).
 */
export function supersededSessions(sessions: SessionSummary[], change: string, stages: string[], subject = ''): string[] {
  return sessions
    .filter((session) => !session.archivedAt
      && session.openspec?.change === change
      && stages.includes(session.openspec?.stage ?? '')
      && (session.openspec?.subject ?? '') === subject
      && session.state !== 'running' && session.state !== 'needs')
    .map((session) => session.id);
}

/** When one place the code lives last changed (ms since the epoch). */
export interface CodeChangeAt {
  name: string;
  changedAt: number;
}

export type RunState = CheckRun | { kind: 'ran'; at: string; sessionId: string };

/**
 * How an action stands. `last` is the newest finished session of it. Checks
 * are `never`, `fresh` or `stale` (with the places that changed after it);
 * other actions are `ran` once a session finished, and null before.
 */
export function actionRunState(name: string, last: { at: number; sessionId: string } | null, codeChanges: CodeChangeAt[] = [], checks: string[] = CODE_CHECKS): RunState | null {
  const check = checks.includes(name);
  if (!last || !last.at) return check ? { kind: 'never' } : null;
  const at = new Date(last.at).toISOString();
  if (!check) return { kind: 'ran', at, sessionId: last.sessionId };
  const later = codeChanges.filter((change) => change.changedAt > last.at + CHANGE_SLACK_MS);
  if (!later.length) return { kind: 'fresh', at, sessionId: last.sessionId };
  const newest = Math.max(...later.map((change) => change.changedAt));
  return { kind: 'stale', at, sessionId: last.sessionId, changedAt: new Date(newest).toISOString(), sources: later.map((change) => change.name) };
}

/** A run counts only when it ended well: a failed or stopped session did not finish its check. */
const finished = stageFinished;

/**
 * The newest finished session of each stage, archived ones included: putting a
 * finished review away does not undo it. Timed by when its last turn ended
 * (`updatedAt` for sessions from before that was recorded): a rename or an
 * archive moves `updatedAt` but is not a new run.
 */
export function lastFinishedRuns(sessions: SessionSummary[]): Map<string, { at: number; sessionId: string }> {
  const result = new Map<string, { at: number; sessionId: string }>();
  for (const session of sessions) {
    const stage = session.openspec?.stage;
    if (!stage || !finished(session)) continue;
    const at = Date.parse(session.lastTurnEndedAt ?? session.updatedAt) || 0;
    const prev = result.get(stage);
    if (!prev || at > prev.at) result.set(stage, { at, sessionId: session.id });
  }
  return result;
}

/** A check that ran to an answer: a run that failed, was stopped or could not be done says nothing about the code. */
const COMPLETED = new Set(['pass', 'findings', 'unknown']);

/**
 * The newest run of each check: from the run records of Checks runs (ADR-0088, ended with an answer) and from the
 * finished sessions of a check stage that ran on its own before that (`lastFinishedRuns`). The newer one wins.
 */
export function lastCheckRuns(sessions: SessionSummary[], records: ChangeReviewRun[] = []): Map<string, { at: number; sessionId: string }> {
  const result = lastFinishedRuns(sessions);
  for (const record of records) {
    if (!record.endedAt || !record.status || !COMPLETED.has(record.status)) continue;
    const at = Date.parse(record.endedAt) || 0;
    const prev = result.get(record.stage);
    if (!prev || at > prev.at) result.set(record.stage, { at, sessionId: record.sessionId });
  }
  return result;
}

/** The newest ended record of each check, whatever its status: what its last run found. */
export function newestCheckRecords(records: ChangeReviewRun[]): Map<string, ChangeReviewRun> {
  const result = new Map<string, ChangeReviewRun>();
  for (const record of records) {
    if (!record.endedAt || !record.status) continue;
    const prev = result.get(record.stage);
    if (!prev || Date.parse(record.endedAt) > Date.parse(prev.endedAt!)) result.set(record.stage, record);
  }
  return result;
}

/**
 * The checks of a change, one row each in stage order, with how each stands, what its last run found and whether it
 * can start now, for the Checks strip. Empty until there is code to check (tasks.md exists). A check is running while a
 * live Checks session runs it; checks never wait for each other.
 */
export function checkStates(
  change: StageChange | null,
  sessions: SessionSummary[],
  codeChanges: CodeChangeAt[] = [],
  checks: string[] = CODE_CHECKS,
  stages: StageDef[] = STAGES,
  records: ChangeReviewRun[] = [],
): CheckState[] {
  if (!change || change.allDone || change.step < 3) return [];
  const runs = stageRuns(stageItemsOf(sessions.filter((session) => !session.archivedAt)));
  const last = lastCheckRuns(sessions, records);
  const newest = newestCheckRecords(records);
  return checks.map((name) => {
    const running = runs.get(name);
    const enabled = !running && actionEnabled(name, change, false, stages);
    const record = newest.get(name);
    return {
      name,
      icon: stageByName(name, stages)?.icon ?? null,
      run: actionRunState(name, last.get(name) ?? null, codeChanges, checks) as CheckRun,
      result: record?.status ? { status: record.status, counts: record.counts ?? { high: 0, medium: 0, low: 0 }, report: record.report ?? null } : null,
      enabled,
      waitText: enabled ? null : running ? `${name} is already running` : actionWaitText(name, change, stages),
      running: running ? { sessionId: running.sessionId, state: running.kind === 'needs' ? 'needs' : 'running' } : null,
    };
  });
}

/** The checks that were never run or are out of date, and can start now. */
export const checksToRun = (checks: CheckState[]): CheckState[] =>
  checks.filter((check) => check.enabled && !check.running && (check.run.kind === 'never' || check.run.kind === 'stale'));

// ---------- when the code last changed ----------

/** The mtime of a path, or of the nearest folder above it that still exists (a deleted file changed its folder). */
function mtimeOf(file: string, stop: string): number {
  let current = file;
  for (let depth = 0; depth < 40; depth += 1) {
    try {
      return fs.statSync(current).mtimeMs;
    } catch {
      const parent = path.dirname(current);
      if (parent === current || !parent.startsWith(stop)) return 0;
      current = parent;
    }
  }
  return 0;
}

const DIRTY_LISTED = 8;

/** The branch in the `## ` header of `git status -b`; null for a detached HEAD, and for a branch with no commit yet. */
export function branchOfStatus(header: string): string | null {
  if (header.startsWith('HEAD (no branch)')) return null;
  const fresh = /^(?:No commits yet on|Initial commit on) (.+)$/.exec(header);
  const name = fresh ? fresh[1]! : header.split('...')[0]!.split(' [')[0]!;
  return name.trim() || null;
}

const inExcluded = (relative: string) => relative === EXCLUDED_DIR || relative.startsWith(`${EXCLUDED_DIR}/`);

/**
 * When the code in `dir` (outside `openspec/`) last changed: the newest of the
 * last commit that touched it on the current branch and the mtime of each
 * uncommitted file. A folder that is not a git repo reports an error and no
 * time, so its checks never go stale.
 */
export async function readCodeChange(dir: string, name = dir): Promise<CodeChange & { ms: number | null }> {
  const pathspec = ['--', '.', `:(exclude)${EXCLUDED_DIR}`];
  const opts = { cwd: dir, timeoutMs: GIT_TIMEOUT_MS };
  // One round of git spawns, not four in a row: on Windows each spawn costs tens of milliseconds and the four
  // answers do not depend on each other (the top level is only needed to resolve the status paths at the end).
  const [toplevel, log, head, status] = await Promise.all([
    exec('git', ['rev-parse', '--show-toplevel'], opts),
    exec('git', ['log', '-1', '--format=%H %ct', ...pathspec], opts),
    exec('git', ['rev-parse', 'HEAD'], opts),
    exec('git', ['status', '--porcelain=v1', '-z', '-b', '--untracked-files=all', ...pathspec], opts),
  ]);
  if (toplevel.code !== 0) {
    return { name, changedAt: null, what: null, error: 'not a git repo: checks cannot go out of date here', ms: null };
  }
  const top = path.resolve(toplevel.stdout.trim());
  const base = path.resolve(dir);
  let newest = 0;
  let what: string | null = null;

  if (log.code === 0) {
    const [sha, seconds] = log.stdout.trim().split(' ');
    const at = Number(seconds) * 1000;
    if (sha && Number.isFinite(at) && at > 0) {
      newest = at;
      what = `commit ${sha.slice(0, 7)}`;
    }
  }

  const commit = head.code === 0 ? head.stdout.trim() || null : null;
  if (status.code !== 0) {
    return { name, changedAt: newest ? new Date(newest).toISOString() : null, what, error: status.stderr.trim() || 'git status failed', ms: newest || null, branch: null, commit, dirty: 0, dirtyFiles: [] };
  }
  const entries = status.stdout.split('\0');
  let seen = 0;
  let branch: string | null = null;
  const dirtyFiles: string[] = [];
  for (let index = 0; index < entries.length && seen < MAX_FILES; index += 1) {
    const entry = entries[index]!;
    if (entry.startsWith('## ')) {
      branch = branchOfStatus(entry.slice(3));
      continue;
    }
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const file = entry.slice(3);
    // A rename or copy is followed by its old path, which is not a file of its own.
    if (code[0] === 'R' || code[0] === 'C') index += 1;
    const absolute = path.resolve(top, file);
    const relative = path.relative(base, absolute).split(path.sep).join('/');
    if (relative.startsWith('..') || inExcluded(relative)) continue;
    seen += 1;
    if (dirtyFiles.length < DIRTY_LISTED) dirtyFiles.push(relative);
    const at = mtimeOf(absolute, base);
    if (at > newest) {
      newest = at;
      what = relative;
    }
  }
  return { name, changedAt: newest ? new Date(newest).toISOString() : null, what, error: null, ms: newest || null, branch, commit, dirty: seen, dirtyFiles };
}
