import fs from 'node:fs';
import path from 'node:path';
import type { CheckRun, CheckState, CodeChange, SessionSummary } from '@howlness/protocol';
import { exec } from '../../exec.js';
import { actionClashes, actionEnabled, actionWaitText, canonicalCheckName, clashText, MERGED_CHECK, MERGED_PAIR, mergedCheckStages, STAGES, stageByName, stageFinished, stageRuns, stateKind, visibleStages, type StageChange, type StageDef } from './stages.js';
export { canonicalCheckName, MERGED_CHECK };

/**
 * The code checks of a change (the stages flagged `check`: E2E Validation, Code review and
 * Code quality today, custom check stages later) and whether each is still
 * true: `never` run, `fresh`, or `stale` when the code changed after the check
 * last finished. Ported from the legacy tool's `actionRunState`, `checkStates`,
 * `orderChecks`, `moveCheck` and `checksToRun`.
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

/** The pair the merged check runs (quality first), or null when the folder has not got both code checks. */
export const mergedPair = (stages: StageDef[] = visibleStages()): [string, string] | null => mergedCheckStages(stages);

/**
 * One run of the merged check: the two stages it started, in order, and when it ended. Its code state is the moment it
 * ends: what the fixer changed inside it never makes its own review out of date, and only a later code change does.
 */
export interface CheckOperation {
  id: string;
  startedAt: string;
  endedAt: string | null;
  /** The stages of the pair, quality first. */
  stages: string[];
  /** The stages that have finished so far. */
  done: string[];
}

/**
 * How the merged check stands: `never` before its first run, `fresh` once an operation ran both halves and nothing
 * changed after it, `stale` when the code changed after the operation finished (with the places). Without an operation
 * record (a change whose two stages ran separately before the merge), or when the newest one ended early, the later of
 * the two last finished runs is the unit.
 */
export function mergedRun(
  pair: [string, string],
  operation: CheckOperation | null,
  last: Map<string, { at: number; sessionId: string }>,
  codeChanges: CodeChangeAt[] = [],
): CheckRun {
  // Only an operation that ran both halves says when the pair was last checked: one that ended early (the fixer failed
  // or was stopped, so the review never ran) leaves the pair where its last finished runs left it.
  const completed = !!operation?.endedAt && operation.stages.every((name) => operation.done.includes(name));
  const ended = completed && operation?.endedAt ? Date.parse(operation.endedAt) : 0;
  const first = last.get(pair[0]);
  const second = last.get(pair[1]);
  // The verdict is the review's: it reads the code the fixer left, so its session (and its document) is the result.
  const sessionId = second?.sessionId ?? first?.sessionId ?? '';
  const at = ended || Math.max(first?.at ?? 0, second?.at ?? 0);
  if (!at) return { kind: 'never' };
  const iso = new Date(at).toISOString();
  const later = codeChanges.filter((change) => change.changedAt > at + CHANGE_SLACK_MS);
  if (!later.length) return { kind: 'fresh', at: iso, sessionId };
  const newest = Math.max(...later.map((change) => change.changedAt));
  return { kind: 'stale', at: iso, sessionId, changedAt: new Date(newest).toISOString(), sources: later.map((change) => change.name) };
}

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

/** The merged pair when both its stages are checks of this folder, else null. */
const pairIn = (checks: string[]): [string, string] | null =>
  (checks.includes(MERGED_PAIR[0]) && checks.includes(MERGED_PAIR[1]) ? [...MERGED_PAIR] : null);

/**
 * The checks in the order the user saved: unknown names are dropped, checks missing from `order` follow in stage order.
 * The merged check's name (current or legacy) stands for its two stages, quality first, so an order saved for the one
 * row keeps the place that row had.
 */
export const orderChecks = (order: unknown, checks: string[] = CODE_CHECKS): string[] => {
  const list = Array.isArray(order) ? order.filter((name): name is string => typeof name === 'string').map(canonicalCheckName) : [];
  const pair = pairIn(checks);
  const expanded = list.flatMap((name) => (name === MERGED_CHECK && pair ? [...pair] : [name]));
  const saved = expanded.filter((name, index) => checks.includes(name) && expanded.indexOf(name) === index);
  return [...saved, ...checks.filter((name) => !saved.includes(name))];
};

/**
 * The rows the Checks strip shows for a saved order: the merged check's two stages collapse into one row where the
 * first of them stands.
 */
export function displayedChecks(order: unknown, checks: string[] = CODE_CHECKS, stages: StageDef[] = STAGES): string[] {
  const list = orderChecks(order, checks);
  const pair = mergedPair(stages);
  if (!pair || !checks.includes(pair[0]) || !checks.includes(pair[1])) return list;
  const at = list.findIndex((name) => pair.includes(name));
  const rows = list.filter((name) => !pair.includes(name));
  rows.splice(at < 0 ? 0 : at, 0, MERGED_CHECK);
  return rows;
}

/**
 * The stage names to start for the checks the user picked, in the order the strip shows them: the merged check runs
 * as its pair (quality first) where its row stands. A stage picked by its own name (an older window or a script)
 * still runs on its own, in the saved order.
 */
export function checksToStart(order: unknown, wanted: string[], checks: string[] = CODE_CHECKS, stages: StageDef[] = STAGES): string[] {
  const picked = new Set(wanted.map(canonicalCheckName));
  const list = orderChecks(order, checks);
  const pair = mergedPair(stages);
  const canMerge = !!pair && checks.includes(pair[0]) && checks.includes(pair[1]);
  const names: string[] = [];
  for (const row of displayedChecks(order, checks, stages)) {
    if (canMerge && row === MERGED_CHECK) {
      if (picked.has(MERGED_CHECK)) names.push(...pair!);
      else names.push(...list.filter((name) => pair!.includes(name) && picked.has(name)));
    } else if (picked.has(row)) {
      names.push(row);
    }
  }
  return names;
}

/** `order` with `name` moved `delta` places (-1 up, 1 down), kept inside the list. */
export const moveCheck = (order: unknown, name: string, delta: number, checks: string[] = CODE_CHECKS): string[] => {
  const list = orderChecks(order, checks);
  const from = list.indexOf(name);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= list.length) return list;
  list.splice(to, 0, list.splice(from, 1)[0]!);
  return list;
};

/**
 * The checks of a change with how each stands and whether it can start now,
 * for the Checks strip. Empty until there is code to check (tasks.md exists).
 */
export function checkStates(
  change: StageChange | null,
  sessions: SessionSummary[],
  codeChanges: CodeChangeAt[] = [],
  order: unknown = [],
  checks: string[] = CODE_CHECKS,
  stages: StageDef[] = STAGES,
  queued: string[] = [],
  operations: CheckOperation[] = [],
): CheckState[] {
  if (!change || change.allDone || change.step < 3) return [];
  const live = sessions.filter((session) => !session.archivedAt);
  const runs = stageRuns(live.map((session) => ({ sessionId: session.id, stage: session.openspec?.stage ?? null, kind: stateKind(session) })));
  const last = lastFinishedRuns(sessions);
  // Checks run one at a time: while one runs or waits in the queue, the others cannot start by hand.
  const busyNames = new Set([...runs.keys(), ...queued]);
  const pair = mergedPair(stages);
  if (pair && checks.includes(pair[0]) && checks.includes(pair[1])) {
    // One check: the pair runs quality first and review second, as one operation with one code state.
    const operation = newestOperation(operations);
    const running = runs.get(pair[0]) ?? runs.get(pair[1]) ?? null;
    const queuedHalf = queued.find((name) => pair.includes(name));
    const enabled = !running && !queuedHalf && !change.allDone && change.step >= 3;
    const done = operation && !operation.endedAt
      ? operation.done.length
      : (last.get(pair[0]) ? 1 : 0) + (last.get(pair[1]) ? 1 : 0);
    const start = operation && !operation.endedAt
      ? operation.stages.indexOf(running?.stage ?? '') >= 0
        ? `operation ${operation.done.length + 1}/2`
        : null
      : null;
    const mergedRow: CheckState = ({
      name: MERGED_CHECK,
      // Both stage icons: the bubble draws a check's icon as text, like the other stages' emoji.
      icon: '🔍✨',
      run: mergedRun(pair, operation, last, codeChanges),
      enabled,
      waitText: enabled ? null : running
        ? `the ${running.stage?.toLowerCase() ?? 'check'} half is running${start ? ` (${start})` : ''}`
        : queuedHalf ? 'it starts when the check before it finishes'
          : actionWaitText(pair[0], change, stages),
      running: running ? { sessionId: running.sessionId, state: running.kind === 'needs' ? 'needs' : 'running' } : null,
      stages: pair,
      stagesDone: Math.min(done, 2),
    });
    // The pair is one row where the first of its stages would be; any other check keeps its own.
    return displayedChecks(order, checks, stages).map((name) => {
      if (name === MERGED_CHECK) return mergedRow;
      return singleRow(name);
    });
  }
  return orderChecks(order, checks).map((name) => singleRow(name));

  function singleRow(name: string): CheckState {
    const busy = actionClashes(name, busyNames, checks);
    const enabled = actionEnabled(name, change, busy, stages);
    const running = runs.get(name);
    const run = actionRunState(name, last.get(name) ?? null, codeChanges, checks) as CheckRun;
    return {
      name,
      icon: stageByName(name, stages)?.icon ?? null,
      run,
      enabled,
      waitText: enabled ? null : running ? `${name} is already running` : queued.includes(name) ? `${name} is queued: it starts when the check before it finishes` : busy ? clashText(name, busyNames, checks) : actionWaitText(name, change, stages),
      running: running ? { sessionId: running.sessionId, state: running.kind === 'needs' ? 'needs' : 'running' } : null,
    };
  }
}

/** The newest operation of a change (the array is kept oldest first). */
export const newestOperation = (operations: CheckOperation[]): CheckOperation | null => operations.at(-1) ?? null;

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
