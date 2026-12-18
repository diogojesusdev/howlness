/**
 * What may be out of date in an OpenSpec change, and the next steps that follow from it.
 *
 * The engine computes both deterministically from file times, stage runs, code checks and the code repos' git and
 * GitHub state (`apps/engine/src/features/openspec/invalidations.ts` and `next-candidates.ts`). They reach agents as
 * text through `openspec_status` and as pinned `suggest_next_steps` buttons, and anything else (a change timeline, a
 * panel) as data from `GET /api/scopes/:id/openspec/changes/:change/next-steps`. Nothing here is UI-specific.
 */

import type { NextAction } from './next-actions.js';

/**
 * What a fact is about:
 * - `specs`: the delta specs and tasks.md, against the code of one repo (a heuristic: newer code *may* need Update change);
 * - `review`: review.md, against the proposal, design and delta specs it reviewed;
 * - `verify`: verify.md, against the code of one repo;
 * - `code-check`: one code check (Code review, Code quality, …), against the code;
 * - `push`: one repo's local work that is not on its remote yet (uncommitted files, unpushed commits);
 * - `ci`: the CI of one repo's open pull request;
 * - `deploy`: one repo that deploys to its feature environment on push, against its K8S env links: pushed work newer than
 *   the last link may need the services re-linked once CI passes.
 */
export type InvalidationArtifact = 'specs' | 'review' | 'verify' | 'code-check' | 'push' | 'ci' | 'deploy';

/** `fresh`: nothing newer outdates it. `stale`: something did (see `cause`). `unknown`: it could not be told (yet). */
export type InvalidationState = 'fresh' | 'stale' | 'unknown';

export interface Invalidation {
  artifact: InvalidationArtifact;
  /** Which one, when the artifact has several of a kind: the code check's name. */
  name?: string;
  state: InvalidationState;
  /** One plain sentence: why it is in this state. Heuristic facts say "may". */
  cause: string;
  /**
   * When it began: for `stale`, when the change that outdated it happened (the newest one known); for `fresh`, when the
   * artifact was last made or confirmed; null when that time is not known.
   */
  since: string | null;
  /** The code repo the fact is about (as the change's code places and report name it). */
  repo?: string;
  /** A deploy fact for a repo that does not deploy on push: the user must deploy and mark it by hand. */
  manual?: boolean;
}

/** What just happened, as far as the rule table cares: it moves the steps that answer it up. */
export type NextStepEvent =
  /** A turn ended that changed code (in these repos, when known). `stage` is the stage of the session that did it. */
  | { kind: 'code_edited'; stage?: string | null; repos?: string[] }
  /** A stage session finished its turn. */
  | { kind: 'stage_finished'; stage: string }
  /** Work was pushed to a repo. */
  | { kind: 'pushed'; repo?: string }
  /** A pull request was opened, updated or merged. */
  | { kind: 'pr_changed'; repo?: string }
  /** A pull request's CI result changed. */
  | { kind: 'ci_changed'; repo?: string };

/** One ranked next step: a typed action, a short label and why it is offered now. */
export interface NextStepCandidate {
  action: NextAction;
  label: string;
  /** One short sentence: why this step, now. */
  reason: string;
  /** Higher comes first; only the order means anything. */
  score: number;
}

/** GET …/openspec/changes/:change/next-steps: what may be out of date, and the ranked next steps. */
export interface ChangeNextSteps {
  change: string;
  readAt: string;
  /** The stage the steps were ranked for (null: the change master's view). */
  stage: string | null;
  invalidations: Invalidation[];
  candidates: NextStepCandidate[];
  /**
   * Whether the code repos' pull requests and CI were read for this answer (or a recent read was reused). Without it the
   * `ci` facts are missing and `push` only knows uncommitted files.
   */
  reposRead: boolean;
}
