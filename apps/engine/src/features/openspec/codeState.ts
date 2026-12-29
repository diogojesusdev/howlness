import fs from 'node:fs';
import path from 'node:path';
import type { ChangeReviewRun, CodeChange, ReviewCodeState } from '@howlness/protocol';
import { sameRepo } from '../../env/localenv.js';
import { CHECKS_STAGE, reportingStage, stageByName } from './stages.js';

/**
 * Which code a check run was started on. A review's own text says what it found; this says what it found it in: the
 * commit each repo was on, and whether uncommitted work sat on top of it (a commit alone does not describe that).
 *
 * The app reads it when the run starts, writes it beside the review documents (`{review folder}/.runs/<session>.json`,
 * a folder `listReviews` never lists) and tells the agent in its prompt. It never blocks a run: uncommitted work is part
 * of what a check reads. A parallel Checks run (ADR-0090) keeps one record per check, with when it ended, its status,
 * its counts and the combined report it wrote.
 */

const RUNS_DIR = '.runs';
const MAX_RUNS = 200;
const SHORT = 7;
const LISTED_IN_PROMPT = 5;

export const shortCommit = (commit: string | null | undefined): string => (commit ? commit.slice(0, SHORT) : 'no commit');

/** The part of a reading that is the code state (a reading also carries when the code changed and what). */
export function toCodeState(reading: CodeChange): ReviewCodeState {
  return {
    name: reading.name,
    branch: reading.branch ?? null,
    commit: reading.commit ?? null,
    dirty: reading.dirty ?? 0,
    dirtyFiles: reading.dirtyFiles ?? [],
  };
}

const plural = (count: number) => `${count} uncommitted file${count === 1 ? '' : 's'}`;

/** "a1b2c3d", or "a1b2c3d + 3 uncommitted files". */
export function describeCommit(state: Pick<ReviewCodeState, 'commit' | 'dirty'>): string {
  return state.dirty > 0 ? `${shortCommit(state.commit)} + ${plural(state.dirty)}` : shortCommit(state.commit);
}

const filesOf = (state: ReviewCodeState): string => {
  const shown = state.dirtyFiles.slice(0, LISTED_IN_PROMPT).join(', ');
  const more = state.dirty - Math.min(state.dirtyFiles.length, LISTED_IN_PROMPT);
  return more > 0 ? `${shown}, and ${more} more` : shown;
};

/**
 * What the prompt of a check says about the code it starts on, so the agent knows what it reads and says so in
 * its answer. A review is also asked to open each file with the commit it reviewed.
 */
export function codeStateNote(stageName: string, states: ReviewCodeState[]): string {
  if (!states.length) return '';
  const lines = states.map((state) => {
    const where = `${state.branch ? `branch ${state.branch}` : 'a detached HEAD'} at ${shortCommit(state.commit)}`;
    return `- ${state.name}: ${where}, ${state.dirty > 0 ? `${plural(state.dirty)} (${filesOf(state)})` : 'nothing uncommitted'}.`;
  });
  const dirty = states.some((state) => state.dirty > 0);
  const out = ['Code state when this run started (read by the app, not by you):', ...lines];
  if (stageName === CHECKS_STAGE || stageByName(stageName)?.check) {
    // A check of a Checks run writes no document: the app puts its answer in the combined report, with the commit.
    if (dirty) out.push('The uncommitted files are part of the code you check: read them as they are, and change nothing.');
  } else if (reportingStage(stageName)) {
    out.push(
      'Start each document with one line, `Reviewed: <repo> @ <commit>` (add ` + uncommitted changes` for a repo that has any), so it says which code it describes.'
      + (dirty ? ' The uncommitted files are part of the code you check; say in the document that they are in no commit yet, so it cannot be tied to a commit alone.' : ''),
    );
  } else if (dirty) {
    out.push('The uncommitted files above were there before you started: they may be the user\'s own work in progress. Git cannot tell your edits from theirs, so name in your answer each fix you made in one of those files.');
  }
  return out.join('\n');
}

/** What an agent that started a check, or the user, is told when a repo has uncommitted work; null when none has. */
export function dirtyWarning(stageName: string, states: ReviewCodeState[]): string | null {
  const dirty = states.filter((state) => state.dirty > 0);
  if (!dirty.length) return null;
  const where = dirty.map((state) => `${state.name} (${plural(state.dirty)}, on ${shortCommit(state.commit)})`).join('; ');
  return reportingStage(stageName)
    ? `Uncommitted changes in ${where}: the review covers them, but they are in no commit, so it cannot be tied to one. Commit first when the review should match a commit.`
    : `Uncommitted changes in ${where}: ${stageName} leaves its fixes uncommitted too, so they will mix with that work in git. Commit first to keep them apart.`;
}

/** What `listReviews` needs of the run records, read from `{review folder}/.runs`. */
export function readRuns(folder: string): ChangeReviewRun[] {
  const dir = path.join(folder, RUNS_DIR);
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  const runs: ChangeReviewRun[] = [];
  for (const name of names.slice(-MAX_RUNS)) {
    try {
      const value = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as Partial<ChangeReviewRun>;
      if (typeof value.sessionId === 'string' && typeof value.startedAt === 'string' && Array.isArray(value.code)) {
        runs.push({
          sessionId: value.sessionId,
          stage: String(value.stage ?? ''),
          startedAt: value.startedAt,
          code: value.code,
          ...(typeof value.endedAt === 'string' ? { endedAt: value.endedAt } : {}),
          ...(typeof value.status === 'string' ? { status: value.status } : {}),
          ...(value.counts && typeof value.counts === 'object' ? { counts: value.counts } : {}),
          ...(typeof value.report === 'string' ? { report: value.report } : {}),
        });
      }
    } catch {
      // A record that does not read is no record: its review just shows no commit.
    }
  }
  return runs;
}

/**
 * Keeps the run of a session: best effort, because a review without a commit is still a review. `key` names the file
 * when one session keeps several records (one per check of a Checks run); it defaults to the session.
 */
export function writeRun(folder: string, run: ChangeReviewRun, key: string = run.sessionId): void {
  try {
    const dir = path.join(folder, RUNS_DIR);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${key.replace(/[^\w-]/g, '_')}.json`), JSON.stringify(run, null, 2));
  } catch {
    // Same: never fail a start over its record.
  }
}

/** A review file's name without its `-YYYYMMDD-HHMM[-kind]` stamp: the repo it is about (the whole name when it has none). */
export const repoOfReview = (repo: string): string => repo.replace(/-\d{8}-\d{4}(?:-[\w-]+)?$/, '');

/** The single document an E2E Validation run writes into the review folder (`e2e.md`). */
export const E2E_REPORT = /^e2e(?:-validation)?\.md$/i;

/** The combined report a Checks run writes into the review folder (ADR-0090). */
export const CHECKS_REPORT = /^checks-\d{8}-\d{4}(?:-\d+)?\.md$/i;

/**
 * Which check wrote a document of the review folder: `e2e.md` is E2E Validation's, a `checks-*.md` report any check's
 * of a Checks run, every other file a Code review's.
 */
export const reportWriter = (file: string): ((stage: string) => boolean) =>
  E2E_REPORT.test(file) ? (stage) => /e2e/i.test(stage)
    : CHECKS_REPORT.test(file) ? (stage) => reportingStage(stage)
      : (stage) => reportingStage(stage) && !/e2e/i.test(stage);

/**
 * The run that wrote a review: the newest reporting run of this change that had started when the file was written
 * (`writer` narrows it to the check the file belongs to). The file does not name its session, so the time is all
 * there is; `slackMs` absorbs a clock a moment apart.
 */
export function runOfReview(runs: ChangeReviewRun[], writtenMs: number, slackMs = 5000, writer: (stage: string) => boolean = reportingStage): ChangeReviewRun | null {
  const candidates = runs
    .filter((run) => writer(run.stage) && Date.parse(run.startedAt) <= writtenMs + slackMs)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  return candidates[0] ?? null;
}

/** The run narrowed to the repo a review is about (a delta review over every repo and `e2e.md` keep them all). */
export function runForRepo(run: ChangeReviewRun, repo: string): ChangeReviewRun {
  const name = repoOfReview(repo);
  if (/^(delta|e2e|checks)$/i.test(name)) return run;
  const own = run.code.filter((state) => sameRepo(name, state.name) || sameRepo(state.name, name));
  // A single-repo run names its one repo whatever the file is called; otherwise a review of an unknown repo shows no commit.
  return { ...run, code: own.length ? own : run.code.length === 1 ? run.code : [] };
}
