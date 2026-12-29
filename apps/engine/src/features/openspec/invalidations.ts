import type { ArtifactInfo, ChangeDetail, CheckState, CodeChange, Invalidation, ReportRepo, SessionSummary } from '@howlness/protocol';
import { CHANGE_SLACK_MS, lastFinishedRuns } from './checks.js';
import { repoPlace } from './report-events.js';

/**
 * What may be out of date in a change: per artifact (and per code repo where that matters) a fact that is `fresh`,
 * `stale` or `unknown`, with the cause in one sentence. Pure: `next-steps-gather.ts` reads the file times, the code
 * changes and the repos' report, this compares them. Like the code checks (`checks.ts`), a thing is out of date when
 * what it depends on changed after it was last made, with `CHANGE_SLACK_MS` for writes that land just after a turn.
 *
 * The facts are deliberately few and checkable: no "local environment older than the code" (the stacks hot-reload),
 * and the specs-against-code and deploy facts are heuristics, so they say "may".
 */

/** Artifacts that are not the plan itself: review.md judges it, verify.md checks the code against it. */
const NOT_PLANNING = new Set(['review', 'verify']);
/**
 * Stages whose finished turn brings the plan and the code back in line: Update change rewrites the specs, Code quality
 * only tidies (it changes no behaviour), and Apply's own turn end counts as its last edits landing where the tasks say
 * (a later drift is still newer than it).
 */
const RECONCILING_STAGES = ['Apply', 'Update change', 'Code quality'];

export interface InvalidationInput {
  detail: Pick<ChangeDetail, 'step' | 'archived' | 'artifacts' | 'sessions' | 'taskList' | 'tasks'>
    & Partial<Pick<ChangeDetail, 'documents'>>;
  /** When each file of the change last changed (ms since the epoch), keyed by its path as `detail.artifacts` gives it. */
  fileTimes: Record<string, number>;
  /** When the code of each place (target repo, or the folder itself) last changed. */
  code: CodeChange[];
  checks: CheckState[];
  /** The code repos' report (pull request, CI, local work), when it was read. */
  repos?: ReportRepo[] | null;
  /** Places (as the code and report name them) that deploy to their feature environment on push. */
  deploys?: string[];
  /**
   * Places whose deploy mode is manual, mapped to the pushed head time (ms) marked deployed, or null when unmarked. A
   * place in neither this nor `deploys` has no chosen mode and gets no deploy fact.
   */
  manual?: Record<string, number | null>;
  /** When the change's K8s env cluster links were last set (ms); absent or null: it has none set, so no deploy facts. */
  linkedAt?: number | null;
}

const iso = (ms: number | null | undefined): string | null => (ms ? new Date(ms).toISOString() : null);
const clock = (ms: number): string => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** The newest time of the given files, or 0 when none of them has one. */
const newest = (paths: string[], times: Record<string, number>): number => paths.reduce((max, file) => Math.max(max, times[file] ?? 0), 0);

/** The files of an artifact; a review.md or verify.md the schema does not declare is still found among the documents. */
function artifactPaths(detail: InvalidationInput['detail'], id: string): string[] {
  const own = detail.artifacts.find((artifact) => artifact.id === id)?.paths ?? [];
  if (own.length) return own;
  const file = `${id}.md`;
  return (detail.documents ?? []).filter((doc) => doc.name === file).map((doc) => doc.path);
}

const planningPaths = (artifacts: ArtifactInfo[], options: { tasks: boolean }): string[] => artifacts
  .filter((artifact) => !NOT_PLANNING.has(artifact.id) && (options.tasks || artifact.id !== 'tasks'))
  .flatMap((artifact) => artifact.paths);

const codeMs = (place: CodeChange): number | null => (place.changedAt ? Date.parse(place.changedAt) || null : null);

const lastRunOf = (sessions: SessionSummary[], stages: string[]): number => {
  const last = lastFinishedRuns(sessions);
  return stages.reduce((max, stage) => Math.max(max, last.get(stage)?.at ?? 0), 0);
};

const runningStage = (sessions: SessionSummary[], stages: string[]): string | null => sessions
  .find((session) => !session.archivedAt && stages.includes(session.openspec?.stage ?? '') && (session.state === 'running' || session.state === 'needs'))
  ?.openspec?.stage ?? null;

/** The facts of one change, in a fixed order: specs, review, verify, code checks, then per repo push and CI. */
export function changeInvalidations(input: InvalidationInput): Invalidation[] {
  const { detail, fileTimes, code, checks } = input;
  if (detail.archived) return [];
  const facts: Invalidation[] = [];
  const tasks = detail.taskList ? { done: detail.taskList.done, total: detail.taskList.total } : detail.tasks;
  const allDone = !!tasks && tasks.total > 0 && tasks.done === tasks.total;
  const verifyPaths = artifactPaths(detail, 'verify');
  const verifyAt = newest(verifyPaths, fileTimes);

  // 1. The specs and tasks against the code. Only once the tasks are all ticked: while they are open, newer code is
  // Apply doing its job. verify.md counts as the plan's confirmation, a finished Update change or Code quality too.
  if (detail.step !== 'Propose' && allDone) {
    const planAt = newest(planningPaths(detail.artifacts, { tasks: true }), fileTimes);
    const reconciledAt = Math.max(planAt, verifyAt, lastRunOf(detail.sessions, RECONCILING_STAGES));
    const busy = runningStage(detail.sessions, RECONCILING_STAGES);
    for (const place of code) {
      const at = codeMs(place);
      if (place.error || !at) {
        facts.push({ artifact: 'specs', state: 'unknown', cause: `When the code in ${place.name} last changed could not be read${place.error ? `: ${place.error}` : ''}.`, since: null, repo: place.name });
      } else if (busy) {
        facts.push({ artifact: 'specs', state: 'unknown', cause: `${busy} is running: compare once it finishes.`, since: null, repo: place.name });
      } else if (at > reconciledAt + CHANGE_SLACK_MS) {
        facts.push({
          artifact: 'specs',
          state: 'stale',
          cause: `The code in ${place.name} changed (${place.what ?? 'last change'}, ${clock(at)}) after the delta specs and tasks.md were last updated (${reconciledAt ? clock(reconciledAt) : 'never'}): they may need Update change.`,
          since: iso(at),
          repo: place.name,
        });
      } else {
        facts.push({ artifact: 'specs', state: 'fresh', cause: `Nothing in ${place.name} changed after the delta specs and tasks.md were last updated.`, since: iso(reconciledAt), repo: place.name });
      }
    }
  }

  // 2. review.md against what it reviewed (tasks.md is left out: Review writes it and Apply ticks it).
  const reviewPaths = artifactPaths(detail, 'review');
  const reviewFile = newest(reviewPaths, fileTimes);
  if (reviewFile) {
    const reviewedAt = Math.max(reviewFile, lastRunOf(detail.sessions, ['Review']));
    const reviewed = detail.artifacts.filter((artifact) => !NOT_PLANNING.has(artifact.id) && artifact.id !== 'tasks' && artifact.paths.length);
    const changed = reviewed
      .map((artifact) => ({ id: artifact.id, at: newest(artifact.paths, fileTimes) }))
      .filter((item) => item.at > reviewedAt + CHANGE_SLACK_MS);
    if (runningStage(detail.sessions, ['Review'])) {
      facts.push({ artifact: 'review', state: 'unknown', cause: 'Review is running: review.md is being rewritten.', since: null });
    } else if (changed.length) {
      const at = Math.max(...changed.map((item) => item.at));
      facts.push({
        artifact: 'review',
        state: 'stale',
        cause: `${changed.map((item) => item.id).join(', ')} changed (${clock(at)}) after review.md was written (${clock(reviewedAt)}): the review may not cover the current specs.`,
        since: iso(at),
      });
    } else {
      facts.push({ artifact: 'review', state: 'fresh', cause: 'Nothing it reviewed changed after review.md was written.', since: iso(reviewedAt) });
    }
  }

  // 3. verify.md against the code, per place.
  if (verifyAt) {
    for (const place of code) {
      const at = codeMs(place);
      if (place.error || !at) continue;
      facts.push(at > verifyAt + CHANGE_SLACK_MS
        ? { artifact: 'verify', state: 'stale', cause: `The code in ${place.name} changed (${clock(at)}) after verify.md was written (${clock(verifyAt)}).`, since: iso(at), repo: place.name }
        : { artifact: 'verify', state: 'fresh', cause: `verify.md is newer than the code in ${place.name}.`, since: iso(verifyAt), repo: place.name });
    }
  }

  // 4. The code checks, as the Checks strip already computes them; a check that never ran is not out of date.
  for (const check of checks) {
    const run = check.run;
    if (run.kind === 'stale') {
      facts.push({ artifact: 'code-check', name: check.name, state: 'stale', cause: `The code changed (${run.sources.join(', ') || 'a repo'}) after ${check.name} last ran.`, since: run.changedAt });
    } else if (run.kind === 'fresh') {
      facts.push({ artifact: 'code-check', name: check.name, state: 'fresh', cause: `Nothing changed after ${check.name} last ran.`, since: run.at });
    }
  }

  // 5. Per repo: local work not on the remote, and the CI of an open pull request.
  const repos = input.repos ?? null;
  if (repos) {
    for (const repo of repos) {
      const place = repoPlace(repo);
      const local = repo.local;
      if (local) {
        const bits = [local.changed ? `${plural(local.changed, 'uncommitted file')}` : '', local.unpushed ? `${plural(local.unpushed, 'commit')} not pushed` : ''].filter(Boolean);
        facts.push(bits.length
          ? { artifact: 'push', state: 'stale', cause: `${place}: ${bits.join(', ')}.`, since: null, repo: place }
          : { artifact: 'push', state: 'fresh', cause: `${place}: everything is committed and pushed.`, since: null, repo: place });
      }
      const pr = repo.pr;
      if (!pr || pr.state !== 'OPEN') continue;
      if (repo.failingChecks.length) {
        facts.push({ artifact: 'ci', state: 'stale', cause: `CI fails on #${pr.number} in ${place}: ${repo.failingChecks.slice(0, 3).join(', ')}${repo.failingChecks.length > 3 ? ` +${repo.failingChecks.length - 3}` : ''}.`, since: null, repo: place });
      } else if (repo.notStarted) {
        // Neither passing nor failing: nothing was tested, and nothing in the code can fix it.
        continue;
      } else if (repo.pendingChecks) {
        facts.push({ artifact: 'ci', state: 'unknown', cause: `CI is still running on #${pr.number} in ${place} (${repo.pendingChecks} pending).`, since: null, repo: place });
      } else {
        facts.push({ artifact: 'ci', state: 'fresh', cause: `CI passes on #${pr.number} in ${place}.`, since: null, repo: place });
      }
    }
  } else {
    // Without the report, git still says what is not committed.
    for (const place of code) {
      if (place.dirty) facts.push({ artifact: 'push', state: 'stale', cause: `${place.name}: ${plural(place.dirty, 'uncommitted file')}.`, since: place.changedAt, repo: place.name });
    }
  }

  // 6. Deploy facts: pushed work newer than the K8s env's last link, once the change has cluster links set. A repo whose
  // deploy mode is 'push' needs its services re-linked; a 'manual' one needs a manual deploy and a mark; a repo with
  // no chosen mode gets no deploy fact at all (it stays neutral until the user picks one).
  const linkedAt = input.linkedAt ?? 0;
  const deploys = new Set(input.deploys ?? []);
  const manual = input.manual ?? {};
  if (repos && linkedAt && (deploys.size || Object.keys(manual).length)) {
    for (const repo of repos) {
      const place = repoPlace(repo);
      const flagged = deploys.has(place) || deploys.has(repo.name);
      const manualPlace = !flagged && (place in manual || repo.name in manual);
      if (!flagged && !manualPlace) continue;
      const local = repo.local;
      if (!local || local.changed || local.unpushed) continue; // not pushed yet: the push fact says so
      const head = Date.parse(local.lastCommitAt ?? '') || 0;
      if (!head) continue;
      if (head <= linkedAt + CHANGE_SLACK_MS) {
        facts.push({ artifact: 'deploy', state: 'fresh', cause: `Nothing was pushed in ${place} since the K8s env links were last set (${clock(linkedAt)}).`, since: iso(linkedAt), repo: place, ...(flagged ? {} : { manual: true }) });
        continue;
      }
      const openPr = repo.pr && repo.pr.state === 'OPEN' ? repo.pr : null;
      if (!flagged) {
        const marked = manual[place] ?? manual[repo.name] ?? null;
        if (marked && head <= marked + CHANGE_SLACK_MS) {
          facts.push({ artifact: 'deploy', state: 'fresh', cause: `Manually deployed after the last push (${clock(marked)}).`, since: iso(marked), repo: place, manual: true });
          continue;
        }
      }
      if (openPr && repo.failingChecks.length) {
        facts.push({ artifact: 'deploy', state: 'unknown', cause: `CI fails on #${openPr.number} in ${place}: the pushed work has not deployed.`, since: iso(head), repo: place, ...(flagged ? {} : { manual: true }) });
      } else if (openPr && repo.pendingChecks) {
        facts.push({ artifact: 'deploy', state: 'unknown', cause: `CI is still running on #${openPr.number} in ${place}: the pushed work has not deployed yet.`, since: iso(head), repo: place, ...(flagged ? {} : { manual: true }) });
      } else if (flagged) {
        facts.push({ artifact: 'deploy', state: 'stale', cause: `${place} deploys on push, and the work pushed there (${clock(head)}) is newer than the K8s env links were last set (${clock(linkedAt)}): the services may need re-linking.`, since: iso(head), repo: place });
      } else {
        facts.push({ artifact: 'deploy', state: 'stale', cause: `${place} does not deploy on push: the work pushed there (${clock(head)}) is newer than the K8s env links were last set (${clock(linkedAt)}) and nothing was marked deployed since — deploy it yourself, then mark it deployed.`, since: iso(head), repo: place, manual: true });
      }
    }
  }
  return facts;
}

/** The facts worth naming: stale ones first, then the ones that could not be told. */
export const attentionFacts = (facts: Invalidation[]): Invalidation[] => [
  ...facts.filter((fact) => fact.state === 'stale'),
  ...facts.filter((fact) => fact.state === 'unknown'),
];
