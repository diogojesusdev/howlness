import { nextActionKey, type ChangeDetail, type CheckState, type Invalidation, type NextAction, type NextStepCandidate, type NextStepEvent, type ReportRepo } from '@howlness/protocol';
import { MERGED_CHECK, reviewFixText } from './stages.js';

/**
 * The rule table of a change's next steps: from where the change stands (step, stage buttons, tasks, review), its code
 * checks, what may be out of date (`invalidations.ts`) and what just happened, the typed `suggest_next_steps` actions
 * worth offering, best first, each with a one-line reason. Pure and deterministic: the same state gives the same list.
 *
 * It follows the stage gates the engine already enforces (a step is offered only when its stage button can start) and
 * `APPLY_NEEDS_THE_USER`: while the change is in its Propose step nothing that builds it (Apply, Update change, the
 * code checks) is offered. The desktop's change-master chips (`suggestedPrompts.ts`) rank the same states for typed
 * prompts; this is the engine's typed counterpart, and both read the same stage buttons.
 */

/** Who is asking: the Change Master (no stage), or a stage session (`stage` names it). */
export type CandidateRole = 'change master' | 'stage';

export interface CandidateInput {
  /** The change id, for the typed step actions. */
  change?: string;
  /** The asking session's stage, or null for the Change Master. */
  stage: string | null;
  role: CandidateRole;
  detail: Pick<ChangeDetail, 'step' | 'archived' | 'actions' | 'review' | 'reviewGate' | 'reviewOverride' | 'taskList' | 'tasks' | 'artifacts'>
    & Partial<Pick<ChangeDetail, 'next'>>;
  checks: CheckState[];
  invalidations: Invalidation[];
  /** The change's repos as last read from GitHub: what a pull request waits for (a conflict, comments). */
  repos?: ReportRepo[] | null;
  /** A Sync session has finished: every step before Sync is behind the change, so Archive is the only step left. */
  synced?: boolean;
  lastEvent?: NextStepEvent | null;
}

/** Stages that write the change's code: their sessions can commit, push and fix CI themselves. */
const CODE_WRITERS = new Set(['Apply', 'Update change', 'Code quality']);
/** Stages whose code edits are the plan being carried out, not a departure from it. */
const PLANNED_EDITORS = new Set(['Apply', 'Update change', 'Code quality']);

/** One order everywhere: a pull request that cannot merge, what reviewers wrote, failing checks, then the change's own steps. */
const S = {
  conflict: 160,
  comments: 140,
  ciFailing: 120,
  updateChange: 100,
  editedOutsidePlan: 88,
  relink: 84,
  staleCheck: 80,
  waitCi: 76,
  verifyMissing: 72,
  neverCheckDone: 70,
  continueApply: 65,
  reverify: 58,
  neverCheckOpen: 50,
  review: 60,
  reviewInApply: 45,
  commit: 40,
  next: 35,
  openPr: 30,
  // Boosts from what just happened.
  boost: 15,
} as const;

/** Why a verdict that does not pass holds the change. */
const REVIEW_BLOCKS: Record<string, string> = {
  REVISE: 'The review verdict is REVISE: its findings must be fixed before Apply can start.',
  APPROVE_WITH_CHANGES: 'The review approved with changes that are not applied yet, so Apply stays locked.',
};

/** The action that starts a code check: the merged check and custom checks go by stage name. */
export function checkAction(name: string): NextAction {
  switch (name) {
    case 'E2E Validation': return { kind: 'openspec_stage', stage: 'E2E Validation' };
    case 'Code review': return { kind: 'openspec_code_review' };
    case 'Code quality': return { kind: 'openspec_code_quality' };
    case 'SonarQube': return { kind: 'openspec_sonarqube' };
    case MERGED_CHECK:
    default: return { kind: 'openspec_stage', stage: name };
  }
}

export function nextStepCandidates(input: CandidateInput): NextStepCandidate[] {
  const { detail, checks, invalidations, stage, role } = input;
  const change = input.change ?? '';
  const event = input.lastEvent ?? null;
  const synced = !!input.synced;
  if (detail.archived) return [];
  const out: NextStepCandidate[] = [];
  const add = (action: NextAction, label: string, reason: string, score: number) => out.push({ action, label, reason, score });
  const action = (name: string) => detail.actions.find((item) => item.name === name) ?? null;
  /** The stage button can start now (gates open, not already running). */
  const can = (name: string) => {
    const found = action(name);
    return !!found && found.enabled && !found.running;
  };
  const stale = (artifact: Invalidation['artifact']) => invalidations.filter((fact) => fact.artifact === artifact && fact.state === 'stale');
  const tasks = detail.taskList ? { done: detail.taskList.done, total: detail.taskList.total } : detail.tasks;
  const open = tasks ? Math.max(0, tasks.total - tasks.done) : 0;
  const allDone = !!tasks && tasks.total > 0 && open === 0;
  const finished = event?.kind === 'stage_finished' ? event.stage : null;
  const own = (name: string) => stage === name;

  // A review that does not pass keeps Apply locked: running Review again fixes its findings and gives a new verdict.
  const fixReview = reviewFixText({ review: detail.review, reviewOverride: detail.reviewOverride, tasks });
  const addReviewFix = () => add({ kind: 'openspec_review' }, fixReview!, REVIEW_BLOCKS[detail.review?.verdict ?? ''] ?? 'review.md has no verdict yet, so Apply stays locked.', S.review + (finished === 'Review' ? S.boost : 0));

  // The Propose step plans the change: only the review of the plan is offered (STOP BEFORE APPLY).
  if (detail.step === 'Propose') {
    const review = stale('review')[0];
    if (fixReview && can('Review') && !own('Review')) addReviewFix();
    else if (review && can('Review')) add({ kind: 'openspec_review' }, 'Re-run Review', review.cause, S.review + (finished === 'Propose' ? S.boost : 0));
    else if (!detail.review && hasArtifact(detail, 'review') && hasArtifact(detail, 'proposal', true) && can('Review') && !own('Review')) {
      add({ kind: 'openspec_review' }, 'Start Review', 'The proposal is written and has not been reviewed yet.', S.review + (finished === 'Propose' ? S.boost : 0));
    }
    return rank(out);
  }

  // Once Sync has finished, every step before it (Update change, Verify, the code checks, Review, the deploy re-link,
  // commit and push, Open PR) is behind the change: its delta specs are already merged into openspec/specs/. Archive
  // is the only thing left; when Archive cannot start, nothing is suggested. Failing CI and unpushed commits live in
  // the repo lanes (CI, Push) and do not hold Archive back, the same rule as the Next button (stages.ts nextAction).
  if (synced) {
    const next = detail.next;
    if (next?.enabled && next.name === 'Archive' && !own('Archive')) {
      add({ kind: 'openspec_next_stage' }, 'Archive change', `${next.text}: it is the change's next step.`, S.next + (event?.kind === 'pr_changed' ? S.boost : 0));
    }
    return rank(out);
  }

  // 0. What holds an open pull request before anything else: it cannot merge, or a reviewer waits for an answer.
  for (const repo of role === 'change master' || CODE_WRITERS.has(stage ?? '') ? input.repos ?? [] : []) {
    const pr = repo.pr?.state === 'OPEN' ? repo.pr : null;
    if (!pr) continue;
    const base = pr.base ?? 'its base branch';
    const delegate = role === 'change master' ? ' Delegate it to the session that wrote the code (the Apply session) with message_session; do not run tests, builds or checks yourself.' : '';
    if (pr.conflict) {
      add({ kind: 'send_prompt', prompt: `Pull request #${pr.number} in ${repo.name} conflicts with ${base}. Resolve it: merge ${base} into the change's branch, keep what both sides meant, run the tests that cover the files in conflict, then commit and push the merge. Never force-push.${delegate} Tell me what was in conflict and how it was resolved.` },
        'Let the agent resolve it', `#${pr.number} in ${repo.name} conflicts with ${base}`, S.conflict);
    }
    if (repo.comments?.open) {
      const count = `${repo.comments.open} review comment${repo.comments.open === 1 ? '' : 's'}`;
      add({ kind: 'send_prompt', prompt: `Pull request #${pr.number} in ${repo.name} has ${count} waiting. Read them, make the changes they ask for and push them.${delegate} Tell me first about any comment you disagree with or that changes what this change does.` },
        repo.comments.open === 1 ? 'Handle the comment' : 'Handle the comments', `${count} on #${pr.number} in ${repo.name}`, S.comments);
    }
  }

  // 1. The code moved on from the plan: the specs may need to follow.
  const specs = stale('specs');
  if (specs.length && can('Update change') && !own('Update change')) {
    const editedNow = event?.kind === 'code_edited';
    add({ kind: 'openspec_update_change' }, 'Update change', specs.length === 1 ? specs[0]!.cause : `The code changed after the specs in ${specs.map((fact) => fact.repo).join(', ')}: they may need Update change.`, S.updateChange + (editedNow ? S.boost : 0));
  } else if (event?.kind === 'code_edited' && !PLANNED_EDITORS.has(event.stage ?? stage ?? '') && tasks && tasks.done > 0 && can('Update change')) {
    // Code edited outside Apply while the tasks are still open: the times cannot tell yet, the event can.
    add({ kind: 'openspec_update_change' }, 'Update change', 'This turn changed code outside Apply: the specs and tasks may need to follow.', S.editedOutsidePlan);
  }

  // 2. A failing CI comes before anything else that needs the code to be right.
  for (const fact of stale('ci')) {
    const boost = event?.kind === 'ci_changed' || event?.kind === 'pushed' ? S.boost : 0;
    if (role === 'stage' && CODE_WRITERS.has(stage ?? '')) {
      add({ kind: 'send_prompt', prompt: `${fact.cause} Read the failing checks, fix what this change broke, and report what you changed. Do not push before I confirm.` }, `Fix CI in ${fact.repo}`, fact.cause, S.ciFailing + boost);
    } else if (role === 'change master') {
      add({ kind: 'send_prompt', prompt: `${fact.cause} Find out why from the failing checks (read them; do not re-run anything yourself), and delegate the fix to the session that fits (the Apply session for a code failure).` }, `Fix CI in ${fact.repo}`, fact.cause, S.ciFailing + boost);
    }
  }

  // 2b. A repo that deploys on push: pushed work newer than the K8s env's links calls for re-linking them, once CI passes
  // (while CI runs, the step is to wait for it; a failing CI is the Fix CI step above).
  const ciStale = new Set(stale('ci').map((fact) => fact.repo ?? ''));
  const ciPending = new Set(invalidations.filter((fact) => fact.artifact === 'ci' && fact.state === 'unknown').map((fact) => fact.repo ?? ''));
  for (const fact of invalidations.filter((item) => item.artifact === 'deploy')) {
    if (own('Apply')) continue;
    const repo = fact.repo ?? '';
    const boost = event && (event.kind === 'pushed' || event.kind === 'ci_changed' || event.kind === 'pr_changed') ? S.boost : 0;
    if (fact.state === 'stale' && !ciStale.has(repo) && !ciPending.has(repo)) {
      if (fact.manual) add({ kind: 'openspec_mark_deployed', repo, change }, `Mark ${repo} as deployed`, fact.cause, S.relink + boost);
      else add({ kind: 'openspec_relink_services' }, 'Re-link k8s services', fact.cause, S.relink + boost);
    } else if (fact.state === 'unknown' && ciPending.has(repo) && !ciStale.has(repo)) {
      add({ kind: 'send_prompt', prompt: `${fact.cause} Watch the pull request's checks until they finish (read them with gh pr checks; run nothing yourself), then tell me the result: if they pass, ${fact.manual ? `I will mark ${repo} as deployed.` : 'I will re-link the K8s env services.'}` }, fact.manual ? `Wait for CI, then mark ${repo} as deployed` : 'Wait for CI, then re-link k8s services', fact.cause, S.waitCi + boost);
    }
  }

  // 3. Code checks that are out of date, or never ran. Once Sync has finished they are behind the change (returned
  // above): the Checks strip still shows their state, but Archive is what is left to do.
  // A check that just finished (or code that just changed) makes the checks still to run the natural next step.
  const checkNamesDone = new Set(checks.flatMap((check) => [check.name, ...(check.stages ?? [])]));
  const checkFinished = !!finished && (checkNamesDone.has(finished) || finished === MERGED_CHECK);
  const checkBoost = event?.kind === 'code_edited' || finished === 'Apply' || finished === 'Update change' || checkFinished ? S.boost : 0;
  // With no task done there is no code of this change to check yet: a check that never ran is not due.
  const codeStarted = !tasks || tasks.total === 0 || tasks.done > 0;
  for (const check of checks) {
    if (!check.enabled || check.running || own(check.name) || (check.stages ?? []).some(own)) continue;
    if (check.run.kind === 'stale') add(checkAction(check.name), `Run ${check.name}`, `The code changed after ${check.name} last ran.`, S.staleCheck + checkBoost);
    else if (check.run.kind === 'never' && codeStarted) add(checkAction(check.name), `Run ${check.name}`, `${check.name} has not run on this change yet.`, (allDone ? S.neverCheckDone : S.neverCheckOpen) + checkBoost);
  }

  // 4. The implementation itself: open tasks, a missing or outdated verify.md.
  if (!own('Apply') && can('Apply')) {
    if (open > 0) {
      const started = (tasks?.done ?? 0) > 0;
      add({ kind: 'openspec_apply' }, started ? `Continue Apply (${open} left)` : 'Start Apply', started ? `${open} of ${tasks!.total} tasks are still open.` : 'The plan is reviewed and no task is done yet.', S.continueApply);
    } else if (allDone && hasArtifact(detail, 'verify') && !hasArtifact(detail, 'verify', true)) {
      add({ kind: 'openspec_apply' }, 'Verify the change', 'Every task is ticked but verify.md is not written yet: Apply verifies the change.', S.verifyMissing);
    } else if (allDone && stale('verify').length) {
      add({ kind: 'openspec_apply' }, 'Re-verify', stale('verify')[0]!.cause, S.reverify);
    }
  }

  // 4b. Apply is locked behind the review: the way on is to fix what it found.
  if (fixReview && detail.reviewGate && can('Review') && !own('Review')) addReviewFix();

  // 5. The review no longer covers the specs (after Update change, say); moot once the change is synced (returned above).
  const review = stale('review')[0];
  if (review && can('Review') && !own('Review')) add({ kind: 'openspec_review' }, 'Re-run Review', review.cause, S.reviewInApply + (finished === 'Update change' ? S.boost : 0));

  // 6. Work that is not on the remote: only a session that writes the code commits it.
  const push = stale('push');
  if (push.length && role === 'stage' && CODE_WRITERS.has(stage ?? '')) {
    add({ kind: 'commit_and_push' }, 'Commit and push', push.map((fact) => fact.cause).join(' '), S.commit + (allDone ? S.boost : 0));
  }

  // 7. Shipping: once nothing above is due, the pull request, then Sync and Archive.
  const due = out.some((item) => item.score >= S.reverify);
  // Work not pushed yet is what Open PR pushes; anything else out of date comes first.
  const outOfDate = invalidations.some((fact) => fact.state === 'stale' && fact.artifact !== 'push');
  if (allDone && !due && !outOfDate && can('Open PR') && !own('Open PR')) add({ kind: 'openspec_open_pr' }, 'Open PR', 'Every task is ticked and nothing is out of date.', S.openPr + (event?.kind === 'pushed' ? S.boost : 0));
  const next = detail.next;
  if (next && next.enabled && (next.name === 'Sync' || next.name === 'Archive') && !due && !own(next.name)) {
    add({ kind: 'openspec_next_stage' }, next.name === 'Sync' ? 'Sync specs' : 'Archive change', `${next.text}: it is the change's next step.`, S.next + (event?.kind === 'pr_changed' ? S.boost : 0));
  }
  return rank(out);
}

function hasArtifact(detail: Pick<ChangeDetail, 'artifacts'>, id: string, present = false): boolean {
  const found = detail.artifacts.find((artifact) => artifact.id === id);
  return !!found && (!present || found.present);
}

/** Best first (stable for equal scores), one step per action. */
function rank(list: NextStepCandidate[]): NextStepCandidate[] {
  const seen = new Set<string>();
  return list
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.score - a.item.score || a.index - b.index)
    .map(({ item }) => item)
    .filter((item) => {
      const key = nextActionKey(item.action);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
