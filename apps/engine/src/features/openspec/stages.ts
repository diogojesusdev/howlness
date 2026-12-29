import { canonicalSessionValue, canonicalStageName } from '@howlness/protocol';
import type {
  AssetOrigin,
  CheckState,
  OpenSpecStageChoice,
  OpenSpecStageDefaults,
  OpenSpecStageSettings,
  OpenSpecStageTier,
  OpenSpecStep,
  ReviewVerdict,
  SessionSummary,
  StageAction,
  StageFollowUp,
  StageInfo,
  StageNext,
  StepActivity,
} from '@howlness/protocol';
import { DEFAULT_ARTIFACTS } from './parse.js';

/**
 * The stages of an OpenSpec change: which ones exist, when each can start,
 * which skill runs it and the prompt it starts with. Ported from the legacy tool
 * Workstation's `public/js/openspecStages.js` (PBI, Jira, Figma, Java and
 * SonarQube specifics dropped). Pure: nothing here touches the disk or the
 * sessions; the runner and the routes feed it data.
 *
 * Only these stages start a session. Clarify and Design happen inside Propose,
 * Verify inside Apply. Review runs in the Propose step too, but always in a new
 * session: the change is judged without the context that wrote it. The code checks (E2E Validation, Code review,
 * Code security, Code quality and custom check stages) run in the Apply step, never as sessions of their own: one
 * `Checks` session (CHECKS_STAGE) runs the picked ones side by side as read-only sub-agents and writes one combined
 * report (ADR-0088). Nothing a check finds is fixed by the check: the report is handed to a persona session that judges
 * and fixes the relevant findings. Open PR runs on the `pr-description` skill that ships with
 * howlness unless the folder has its own.
 */

export interface StageDef {
  name: string;
  step: OpenSpecStep;
  kind: 'run' | 'extra';
  /** Words a skill name can contain to run this stage, best first. */
  words: string[];
  /** OpenSpec's own skill name for the stage. */
  own?: string;
  /** A skill that ships with howlness, used when the folder has no skill for the stage. */
  bundled?: string;
  /** Preset the session starts on (default: the user's default preset). */
  preset?: string;
  /** strong: the strongest model tier (settings `openspec.stageDefaults`). */
  tier: 'strong' | 'normal';
  /** The prompt tells the agent which branch the folder is on. */
  branch?: boolean;
  /** Defined but not offered (listed nowhere, refused by the engine). */
  hidden?: boolean;
  /**
   * The stage checks the code: it goes out of date when the code changes after
   * it ran, and it is offered in the Checks strip (custom check stages set it too).
   */
  check?: boolean;
  icon?: string;
  /** A user-defined stage (custom.ts): from the settings library or one folder. */
  custom?: 'global' | 'scope';
  task: string;
  /** Where the stage's earlier work lives, for the follow-up prompt. */
  context: string;
  /** On-request MCP servers its sessions get (`McpServerConfig.onRequest`), such as `kubernetes`. */
  mcp?: string[];
}

export const CODE_REVIEW_PRESET = 'code-reviewer';
export const DEVELOPER_PRESET = 'developer';
/** The builtin skill (builtinJava.ts) the code stages point at, for .java files only (Phase 5.4). */
export const JAVA_SKILL = 'java-conventions';

export const STAGES: StageDef[] = [
  {
    name: 'Propose', step: 'Propose', kind: 'run', words: ['propose', 'proposal'], own: 'openspec-propose', tier: 'strong', branch: true,
    task: 'Propose {change}: if its folder does not exist yet, create it with `openspec new change {change}`. Ask the open questions with ask_user, '
      + 'then write the artifacts the schema asks for up to the design; when the schema has a review, leave test-plan.md and tasks.md to Review.\n'
      + 'Record the code repos the change must edit with the `openspec_repos` tool (`action: "set"`): only repos that must change to implement it, never one that only blocks or is read. '
      + 'Keep an "Affected repos" section in proposal.md in step with it. Track a pull request the change depends on with `openspec_related_pr_add`.',
    context: 'Its proposal, design and delta specs are in openspec/changes/{change}.',
  },
  {
    name: 'Review', step: 'Propose', kind: 'run', words: ['review'], own: 'openspec-review', tier: 'strong', branch: true,
    task: 'Review {change} from what is on disk: read its proposal, design and delta specs against the existing specs and the code they touch. '
      + 'Write review.md with findings blocking first, fix the blocking ones in the artifacts, and end review.md with the lines '
      + '`VERDICT: APPROVE | APPROVE_WITH_CHANGES | REVISE` and `CHANGES_APPLIED: yes | no | n/a`, keeping them true.\n'
      + 'Then write the remaining planning artifacts of {change} in the order its schema asks for (such as test-plan.md and tasks.md). Do not write code: '
      + 'Apply starts once tasks.md exists and the verdict is APPROVE (or APPROVE_WITH_CHANGES with CHANGES_APPLIED: yes).',
    context: 'Its review.md and tasks.md are in openspec/changes/{change}. If the verdict does not pass yet, fix the open findings in the artifacts first, then review again and update both verdict lines.',
  },
  {
    name: 'Open PR', step: 'Propose', kind: 'extra', words: ['open-pr', 'pr-description'], bundled: 'pr-description', tier: 'normal', branch: true, icon: '🔀',
    task: 'Open the pull request for {change} from branch {branch}: commit and push its OpenSpec files (openspec/changes/{change}) and open the PR with `gh`; '
      + 'check for an open PR on the branch first and update it instead of opening another. Write the title and description from the real diff. Do not force-push. Finish with the link.',
    context: 'Its OpenSpec files are in openspec/changes/{change}, on branch {branch}. Check the branch for an open pull request first: update it instead of opening another.',
  },
  {
    name: 'Apply', step: 'Apply', kind: 'run', words: ['apply'], own: 'openspec-apply-change', tier: 'normal', branch: true,
    task: 'Apply the {tasks left} remaining tasks in tasks.md of {change}, one at a time, and tick each when it is verified. The code is in {target repos}.\n'
      + `You orchestrate: do not write the code yourself. Delegate it to the \`${DEVELOPER_PRESET}\` agent with the task tool (its preset is \`${DEVELOPER_PRESET}\`; when your task tool has no such agent, use its general coding agent), one task or a small related group per call. `
      + 'It does not see this conversation, so give it the task text, the folder, the relevant specs and design, and how to test. It cannot commit or push. '
      + 'Check its report against the specs, then tick the task.\n'
      + 'Keep the code repos in step with `openspec_repos` (`action: "add"` or `"remove"`), and track a pull request the change depends on with `openspec_related_pr_add`. Ask before pushing.\n'
      + `For Java code (.java files) only, have it follow the ${JAVA_SKILL} skill; not for other languages.`,
    context: 'The tasks are in openspec/changes/{change}/tasks.md ({tasks left} left). The code is in {target repos}.',
  },
  {
    name: 'Update change', step: 'Apply', kind: 'run', words: ['update-change', 'update'], own: 'openspec-update-change', tier: 'normal', branch: true,
    task: 'Bring {change} up to date with the code: read the change\'s artifacts and code diff, update its proposal, design, specs and tasks to match, '
      + 'and keep its code repos in step with `openspec_repos`: add a repo the change must now edit and remove one it no longer needs.',
    context: 'The proposal, design, specs and tasks are in openspec/changes/{change}.',
  },
  {
    name: 'E2E Validation', step: 'Apply', kind: 'run', words: ['e2e-validation', 'e2e'], bundled: 'ui-check', preset: CODE_REVIEW_PRESET, tier: 'strong', branch: true, check: true, icon: '🧪',
    task: 'Validate {change} end to end through the product\'s UI, as a user would, for the code in {target repos}: run the app the change belongs to and exercise the behaviour it adds or fixes with the browser tools '
      + '(ui_open, ui_snapshot, ui_act, ui_assert, ui_logs, ui_screenshot; ui_close when you are done).\n'
      + 'Start the app the way the repos\' own instructions say (their README or AGENTS.md: their dev server on the ports a worktree hands out, their Playwright setup, or whatever they name), and obey those rules. '
      + 'Never attach to, restart or write into the app or the data folder the user is working in; for howlness itself that means its own worktree server (`npm run dev:fake` with that worktree\'s ports), never the installed window.\n'
      + 'Cover the states the change could break as well as the happy path: empty, error, a narrow width, a long value, the keyboard path and a returning user. '
      + 'Assert what the user should see, and read the console and network log (`ui_logs`) for errors before calling a screen verified; take a screenshot where the result is visual.\n'
      + 'Report only: do not change a tracked file and do not commit. Each failing scenario is a finding, with what you exercised, at which sizes, and the selector or screenshot that shows it; say what was not reached.',
    context: 'The code is in {target repos}.',
  },
  {
    name: 'Code review', step: 'Apply', kind: 'run', words: ['code-review'], preset: CODE_REVIEW_PRESET, tier: 'strong', branch: true, check: true, icon: '🔍',
    task: 'Review the code written for {change} in {target repos}: its branch against the default branch, committed and uncommitted, and against the proposal, design, delta specs and tasks. '
      + 'Correctness first, then risks, missing tests and maintainability. Report only: do not change any code. '
      + 'Each finding names its repo, file and line; say what you could not verify, and give a verdict (APPROVE, APPROVE_WITH_CHANGES or REVISE).\n'
      + `For Java code (.java files) only, also check it against the ${JAVA_SKILL} skill and report violations by rule ID; not for other languages.`,
    context: 'The code is in {target repos}.',
  },
  {
    name: 'Code security', step: 'Apply', kind: 'run', words: ['code-security', 'security'], preset: CODE_REVIEW_PRESET, tier: 'strong', branch: true, check: true, icon: '🛡️',
    task: 'Review the code written for {change} in {target repos} for security problems an attacker could use: its branch against the default branch, committed and uncommitted. '
      + 'Go through the OWASP Top 10 against the changed code and what it calls: injection (SQL, shell, path traversal), broken authentication or authorization, secrets in code, config or logs, '
      + 'SSRF and unvalidated URLs, XSS, unsafe deserialization or eval, insecure defaults, weak cryptography, and vulnerable dependencies the change adds (run the package manager\'s audit when there is one). '
      + 'Severity follows exploitability. Report only: do not change any code. Each finding names its repo, file and line.',
    context: 'The code is in {target repos}.',
  },
  {
    name: 'Code quality', step: 'Apply', kind: 'run', words: ['code-quality'], tier: 'normal', branch: true, check: true, icon: '✨',
    task: 'Check the code quality of the code written for {change} in {target repos}: in each repo look at what its branch changes against the default branch, committed or not. '
      + 'Run the repo\'s own type checks, linters, formatters in check mode, static analysis and tests, and report what the change introduced that fails them, following its conventions; '
      + 'then the quality problems no gate catches (duplication, dead code, confusing names, missing error handling). Report only: do not fix anything, do not commit.\n'
      + `For Java code (.java files) only, check it against the ${JAVA_SKILL} skill and report every violation in the new code by rule ID; not for other languages.`,
    context: 'The code is in {target repos}.',
  },
  {
    name: 'Sync', step: 'Archive', kind: 'run', words: ['sync'], own: 'openspec-sync-specs', tier: 'normal',
    task: 'Sync the delta specs of {change} into the main specs under openspec/specs/.',
    context: 'The delta specs are in openspec/changes/{change}/specs.',
  },
  {
    name: 'Archive', step: 'Archive', kind: 'run', words: ['archive'], own: 'openspec-archive-change', tier: 'normal',
    task: 'Archive {change} once its work is merged: move it to openspec/changes/archive/ as the skill says.',
    context: 'The change is in openspec/changes/{change}.',
  },
];

/** The steps of the bar, each with the stages that run from it (`extras` are one-off jobs that do not move the change on). */
export const STEPS: Array<{ name: OpenSpecStep; actions: string[]; extras: string[] }> = [
  { name: 'Propose', actions: ['Propose', 'Review'], extras: ['Open PR'] },
  { name: 'Apply', actions: ['Apply', 'Update change', 'E2E Validation', 'Code review', 'Code security', 'Code quality'], extras: [] },
  { name: 'Archive', actions: ['Sync', 'Archive'], extras: [] },
];
export const STEP_NAMES: OpenSpecStep[] = STEPS.map((step) => step.name);

/** What a prompt template can name, in the order the settings editor lists it. `summary sources` and
 * `folder branch` are only filled for the stages that use them (the Summary; stages that work on a branch). */
export const STAGE_VARIABLES = ['change', 'change title', 'tasks left', 'skill', 'branch', 'target repos', 'store', 'env folder', 'review folder', 'folder branch', 'summary sources'];

/** The task checklist matters while one of these runs. */
export const TASK_STAGES = ['Apply', 'Update change'];

export const stageByName = (name: string | null | undefined, stages: StageDef[] = STAGES): StageDef | null => stages.find((stage) => stage.name === name) ?? null;

/**
 * The stage tag of the session that runs a change's code checks side by side (ADR-0088). It is not a stage of its own
 * (no button, no template): its session's `openspec.checks` names the checks it runs, and for the stage rules it stands
 * for each of them.
 */
export const CHECKS_STAGE = 'Checks';

/**
 * Whether a check only reports and never changes the code. Every code check does since ADR-0088 (they run on the
 * read-only `checker` persona); the name rule still covers the review stages of older sessions. Such a run records the
 * code it read; its own writes never count as the user's work in progress.
 */
export const reportingStage = (name: string): boolean => name === CHECKS_STAGE || /review|e2e/i.test(name) || stageByName(name)?.preset === CODE_REVIEW_PRESET || !!stageByName(name)?.check;
/** Stages a user (or a Workspace Master) can start now: hidden ones are left out. `stages` adds custom ones (custom.ts). */
export const visibleStages = (stages: StageDef[] = STAGES): StageDef[] => stages.filter((stage) => !stage.hidden);

/** The step index of a stage: the bar's own lists first, else the step a custom stage names. */
export const stepOfAction = (name: string | null | undefined, stages: StageDef[] = STAGES): number => {
  if (name === CHECKS_STAGE) return STEP_NAMES.indexOf('Apply');
  const own = STEPS.findIndex((step) => step.actions.includes(name ?? '') || step.extras.includes(name ?? ''));
  if (own >= 0) return own;
  const def = name ? stageByName(name, stages) : null;
  return def ? STEP_NAMES.indexOf(def.step) : -1;
};

/**
 * The fine-grained step a stage that is not one of the built-ins needs (a
 * custom stage, or the Summary): a check needs code (tasks.md), a Propose
 * stage the proposal, an Apply stage the tasks, an Archive stage every task done.
 */
export const extraStageMinStep = (stage: StageDef): number =>
  (stage.check ? 3 : stage.step === 'Propose' ? 1 : stage.step === 'Apply' ? 3 : 4);

/**
 * A change as the stage rules see it. `step` follows the legacy tool's fine-grained scale:
 * -1 nothing written, 0 clarify, 1 proposal, 2 design (ready for Review),
 * 3 tasks (Apply), 4 tasks all done or verify written, 5 archived.
 */
export interface StageChange {
  name?: string;
  title?: string;
  step: number;
  allDone?: boolean;
  tasks?: { done: number; total: number } | null;
  review?: ReviewVerdict | null;
  reviewOverride?: boolean;
  files?: Array<{ id: string; present: boolean }>;
  /** Artifact ids in schema order; absent = the legacy tool's tdd-workflow order. */
  artifacts?: string[];
}

const schemaHas = (change: StageChange, id: string) => (change.artifacts ?? DEFAULT_ARTIFACTS).includes(id);
const present = (change: StageChange, id: string) => !!change.files?.some((file) => file.id === id && file.present);

/**
 * The fine-grained step of a change from what is on disk. Schema-aware: the
 * "design" point is `design` when the schema has one, else the last artifact
 * before the review/tasks.
 */
export function changeStep(input: {
  archived?: boolean;
  present: string[];
  tasks?: { done: number; total: number } | null;
  artifacts?: string[];
}): number {
  if (input.archived) return 5;
  const artifacts = input.artifacts ?? DEFAULT_ARTIFACTS;
  const has = (id: string) => input.present.includes(id);
  const cut = artifacts.findIndex((id) => id === 'review' || id === 'tasks');
  const planning = cut < 0 ? artifacts : artifacts.slice(0, cut);
  const designLike = artifacts.includes('design') ? 'design' : planning.at(-1);
  const complete = !!input.tasks?.total && input.tasks.done === input.tasks.total;
  let step = -1;
  if (has('clarify')) step = 0;
  if (has('proposal')) step = 1;
  if (designLike && has(designLike)) step = 2;
  if (has('tasks')) step = 3;
  if (has('verify') || (step === 3 && complete)) step = 4;
  return step;
}

/** The bar step (0 Propose, 1 Apply, 2 Archive; -1 nothing yet). */
export const barStep = (change: StageChange): number => (change.step < 0 ? -1 : change.step <= 2 ? 0 : change.step <= 4 ? 1 : 2);

export const stepState = (change: StageChange, index: number): 'done' | 'current' | 'todo' => {
  const at = barStep(change);
  return change.allDone || index < at ? 'done' : index === at ? 'current' : 'todo';
};

/** A change nothing was written for yet (a new change whose Propose has not run). */
export const noChange = (name: string): StageChange => ({ name, step: -1, allDone: false, tasks: null, files: [] });

/** The index into STAGES of the stage that makes sense next, or null once archived. */
export function nextStageIndex(change: StageChange | null): number | null {
  if (!change || change.allDone) return null;
  const name = change.step <= 1 ? 'Propose' : change.step === 2 ? 'Review' : change.step === 3 ? 'Apply' : 'Archive';
  return STAGES.findIndex((stage) => stage.name === name);
}

/**
 * Why Apply cannot start yet because of review.md (null when it can). It only
 * guards the start: once a task is ticked the change is being applied.
 * `reviewOverride` is the user's "Apply anyway". Schemas without a review
 * artifact have no gate.
 */
export function reviewGate(change: StageChange | null): string | null {
  if (!change || change.reviewOverride || change.step !== 3 || change.tasks?.done) return null;
  if (!schemaHas(change, 'review')) return null;
  const review = change.review;
  if (!review) return 'there is no review.md yet: run Review';
  if (review.passed) return null;
  if (!review.verdict) return 'review.md has no "VERDICT:" line';
  if (review.verdict === 'REVISE') return 'the review verdict is REVISE: fix the findings and run Review again';
  return 'the review approved with changes, but "CHANGES_APPLIED:" is not yes yet';
}

const archiveReady = (change: StageChange) => (schemaHas(change, 'verify') ? present(change, 'verify') : change.step >= 4);

/**
 * Future actions wait for their prerequisites; done ones can be revisited.
 * `busy` is set when starting it now would clash (see actionClashes).
 */
export function actionEnabled(name: string, change: StageChange | null, busy = false, stages: StageDef[] = STAGES): boolean {
  if (!change || change.allDone || busy) return false;
  switch (name) {
    case 'Propose': return true;
    case 'Review':
    case 'Open PR': return change.step >= 2;
    case 'Apply': return change.step >= 3 && !reviewGate(change);
    case 'E2E Validation':
    case 'Code review':
    case 'Code security':
    case 'Code quality': return change.step >= 3;
    case 'Update change':
    case 'Sync': return change.step >= 4;
    case 'Archive': return archiveReady(change);
    default: {
      const def = stageByName(name, stages);
      return !!def && change.step >= extraStageMinStep(def);
    }
  }
}

/**
 * Whether starting `name` now clashes with what runs (`running`: stage names).
 * Two sessions of one stage write the same files, and Archive moves the change
 * folder away under any other session. The code checks only read (ADR-0088), so
 * they run side by side with each other and with everything else; a check that
 * is running already is not started twice. `checks` is kept for the callers.
 */
export const actionClashes = (name: string, running: Set<string> | Map<string, unknown>, _checks: string[] = checkStageNames()): boolean =>
  running.has(name)
  || (name === 'Archive' && running.size > 0);

/** The names of the code checks among `stages`. */
export const checkStageNames = (stages: StageDef[] = STAGES): string[] => stages.filter((stage) => stage.check && !stage.hidden).map((stage) => stage.name);

/** Why a clashing `name` waits (for a tooltip or a 409), when it is not its own session that runs. */
export function clashText(name: string, _running: Set<string> | Map<string, unknown>, _checks: string[] = checkStageNames()): string {
  if (name === 'Archive') return 'waits until the other sessions of this change finish: it moves the change folder away under them';
  return 'waits until the other sessions of this change finish';
}

export function actionRevisitable(name: string, change: StageChange | null): boolean {
  if (!change || change.allDone) return false;
  return ((name === 'Propose' || name === 'Review') && change.step >= 3) || (name === 'Apply' && change.step >= 4);
}

/** Why a disabled action waits, for its tooltip. */
export function actionWaitText(name: string, change: StageChange | null, stages: StageDef[] = STAGES): string {
  switch (name) {
    case 'Review':
    case 'Open PR': return 'needs the design first (run Propose)';
    case 'Apply': return (change?.step ?? -1) >= 3
      ? (reviewGate(change) ?? 'not available yet')
      : (change?.step ?? -1) >= 2 ? 'needs tasks.md: run Review, which writes the review and the tasks' : 'needs tasks.md (run Propose, then Review)';
    case 'E2E Validation':
    case 'Code review':
    case 'Code security':
    case 'Code quality': return 'needs code to check: run Apply first';
    case 'Update change':
    case 'Sync': return 'waits until Apply has finished';
    case 'Archive': return change && !schemaHas(change, 'verify') ? 'waits until every task is done' : 'waits until Verify is complete';
    default: {
      const def = stageByName(name, stages);
      if (!def) return 'not available yet';
      const min = extraStageMinStep(def);
      return def.check ? 'needs code to check: run Apply first'
        : min <= 1 ? 'needs the proposal first (run Propose)'
          : min === 3 ? 'needs tasks.md (run Propose, then Review)' : 'waits until Apply has finished';
    }
  }
}

/**
 * Why a coordinating agent cannot start the stage now, or null. The button
 * rules, except that Update change also fits right after the review, where a
 * review that does not pass is fixed.
 */
export function coordinationGate(name: string, change: StageChange, stages: StageDef[] = STAGES): string | null {
  if (change.allDone) return 'the change is already archived';
  if (name === 'Update change') return change.step >= 2 ? null : actionWaitText(name, change);
  if (name === 'Apply' && change.step >= 3) return reviewGate(change);
  return actionEnabled(name, change, false, stages) ? null : actionWaitText(name, change, stages);
}

/**
 * What running Review again is for when review.md does not pass and no task is done yet, or null when nothing has to be
 * fixed. Review fixes the blocking findings itself, so it is the way out of a verdict that keeps Apply locked.
 */
export function reviewFixText(change: Pick<StageChange, 'review' | 'reviewOverride' | 'tasks'>): string | null {
  const review = change.review;
  if (!review || review.passed || change.reviewOverride || change.tasks?.done) return null;
  if (review.verdict === 'REVISE') return 'Fix the review findings';
  return review.verdict === 'APPROVE_WITH_CHANGES' ? 'Apply the review changes' : 'Finish the review';
}

/** One line saying what a stage does next. */
export function nextStepText(stage: StageDef, change: StageChange): string {
  const left = change.tasks ? change.tasks.total - change.tasks.done : 0;
  switch (stage.name) {
    case 'Apply': return left > 0 ? `Apply the remaining ${left} task${left === 1 ? '' : 's'}` : 'Apply the tasks';
    case 'Propose': return 'Propose the change';
    case 'Review': return reviewFixText(change) ?? 'Review the change and write the tasks';
    case 'Open PR': return 'Open the pull request';
    case 'Update change': return 'Update the change';
    case 'E2E Validation': return 'Validate the change through the UI';
    case 'Code review': return 'Review the code';
    case 'Code security': return 'Check the code for security problems';
    case 'Code quality': return 'Check the code quality';
    case 'Sync': return 'Sync the specs';
    default: return 'Archive the change';
  }
}

/** What the Next button needs to know besides the change's files. */
export interface NextFacts {
  /** The code checks and how each stands, when known: one that never ran or is out of date comes before Sync, and before Archive while the change still has to sync. */
  checks?: CheckState[];
  /** A Sync session has finished. */
  synced?: boolean;
}

/** A change that has delta specs has something to sync into the main specs before it is archived. */
export const needsSync = (change: StageChange): boolean => schemaHas(change, 'specs') && present(change, 'specs');

/** A check that has to run (again) before the change is synced and archived: never run, out of date, or running now. */
export const checkPending = (check: CheckState): boolean => !!check.running || check.run.kind === 'never' || check.run.kind === 'stale';

/**
 * The one action the primary "Next" button runs, or null once archived. When
 * the tasks are done but the schema's verify.md is missing, Apply runs again to
 * verify (Apply covers the verification). After that come the code checks that
 * never ran or are out of date (`checks` names them, they run as one check run),
 * then Sync when the change has delta specs, and Archive last: the main specs
 * are brought up to date before the change moves away. Once Sync has finished
 * the change is past its code checks (and a re-run Review): Archive is next,
 * while the Checks strip and the stage dots still show their real state.
 */
export function nextAction(change: StageChange | null, facts: NextFacts = {}): { name: string; text: string; checks?: string[] } | null {
  const index = nextStageIndex(change);
  if (index === null || !change) return null;
  const stage = STAGES[index]!;
  // Apply behind a review that does not pass leads nowhere: Next is the review that unlocks it.
  if (stage.name === 'Apply' && change.review && reviewGate(change)) return { name: 'Review', text: reviewFixText(change) ?? 'Finish the review' };
  if (change.step === 4 && schemaHas(change, 'verify') && !present(change, 'verify')) return { name: 'Apply', text: 'Verify the change' };
  if (stage.name === 'Archive') {
    // Only a change that had a Sync (delta specs) can be past it: a schema without specs never syncs, so its checks still come first.
    const synced = needsSync(change) && !!facts.synced;
    const pending = synced ? [] : (facts.checks ?? []).filter(checkPending);
    if (pending.length) {
      const lead = pending.find((check) => check.running) ?? pending.find((check) => check.enabled) ?? pending[0]!;
      return { name: lead.name, text: pending.length === 1 ? `Run ${lead.name}` : 'Run code checks', checks: pending.map((check) => check.name) };
    }
    if (needsSync(change) && !synced) return { name: 'Sync', text: nextStepText(STAGES[STAGES.findIndex((item) => item.name === 'Sync')]!, change) };
  }
  return { name: stage.name, text: nextStepText(stage, change) };
}

export function stepSubLabel(change: StageChange & { label?: string }, index: number): string {
  const state = stepState(change, index);
  if (state === 'done') return 'done';
  if (state === 'current') {
    return STEP_NAMES[index] === 'Apply' && change.tasks ? `${change.tasks.done}/${change.tasks.total} tasks` : (change.label ?? '').toLowerCase();
  }
  if (STEP_NAMES[index] === 'Archive' && archiveReady(change)) return 'ready to archive';
  return index === 0 ? 'not started' : `after ${STEP_NAMES[index - 1]}`;
}

/** The step a stage works on; sessions without a stage work on the current step. */
export function stepOfStage(name: string | null | undefined, change: StageChange, stages: StageDef[] = STAGES): number {
  const own = stepOfAction(name, stages);
  return own >= 0 ? own : Math.min(Math.max(0, barStep(change)), STEP_NAMES.length - 1);
}

export interface StageItem {
  sessionId: string;
  stage: string | null;
  kind: string;
}

/** What works on each step, by step index. Only running and waiting sessions count; a question wins. */
export function stepActivity<T extends StageItem>(items: T[], change: StageChange, stages: StageDef[] = STAGES): Map<number, T> {
  const result = new Map<number, T>();
  for (const item of items) {
    if (item.kind !== 'needs' && item.kind !== 'running') continue;
    const step = stepOfStage(item.stage, change, stages);
    const prev = result.get(step);
    if (!prev || (item.kind === 'needs' && prev.kind !== 'needs')) result.set(step, item);
  }
  return result;
}

/** The stages working right now, by name (a question wins over a running session of the same stage). */
export function stageRuns<T extends StageItem>(items: T[]): Map<string, T> {
  const result = new Map<string, T>();
  for (const item of items) {
    if (!item.stage || (item.kind !== 'needs' && item.kind !== 'running')) continue;
    const prev = result.get(item.stage);
    if (!prev || (item.kind === 'needs' && prev.kind !== 'needs')) result.set(item.stage, item);
  }
  return result;
}

/** The newest session of each stage that still exists (archived sessions do not count). */
export function latestStageSessions(items: Array<{ sessionId: string; stage: string | null; at: number; archived?: boolean }>): Map<string, { sessionId: string; at: number }> {
  const result = new Map<string, { sessionId: string; at: number }>();
  for (const item of items) {
    if (!item.stage || item.archived) continue;
    const prev = result.get(item.stage);
    if (!prev || item.at > prev.at) result.set(item.stage, { sessionId: item.sessionId, at: item.at });
  }
  return result;
}

export const tasksPhaseActive = (activity: Map<number, { stage: string | null }>): boolean =>
  [...activity.values()].some((item) => TASK_STAGES.includes(item.stage ?? ''));

// ---------- model, preset and skill ----------

export const DEFAULT_STAGE_DEFAULTS: OpenSpecStageDefaults = {
  strong: { model: null, thinking: 'high' },
  normal: { model: null, thinking: 'medium' },
};

/** Fills a saved (possibly partial) `openspec.stageDefaults`. A null model means "the session default". */
export function normalizeStageDefaults(saved: Partial<Record<'strong' | 'normal', Partial<OpenSpecStageTier>>> | null | undefined): OpenSpecStageDefaults {
  const tier = (key: 'strong' | 'normal'): OpenSpecStageTier => ({
    model: typeof saved?.[key]?.model === 'string' && saved[key]!.model!.trim() ? saved[key]!.model!.trim() : null,
    thinking: typeof saved?.[key]?.thinking === 'string' && saved[key]!.thinking!.trim() ? saved[key]!.thinking!.trim() : DEFAULT_STAGE_DEFAULTS[key].thinking,
  });
  return { strong: tier('strong'), normal: tier('normal') };
}

/**
 * The preset, model and thinking a new session of a stage starts with. Propose,
 * Review and Code review read everything critically and get the strong tier;
 * the rest the normal one. Model ids are settings, never hard-coded here.
 */
export function stageDefaults(name: string, defaults: OpenSpecStageDefaults = DEFAULT_STAGE_DEFAULTS, stages: StageDef[] = STAGES): { presetId: string | null; model: string | null; thinking: string; tier: 'strong' | 'normal' } {
  const stage = stageByName(name, stages);
  const tier = stage?.tier ?? 'normal';
  return { presetId: stage?.preset ?? null, model: defaults[tier].model, thinking: defaults[tier].thinking, tier };
}

const cleanText = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/** One stage's choice, valid fields only; undefined when nothing is chosen. */
export function sanitizeStageChoice(value: unknown): OpenSpecStageChoice | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const choice: OpenSpecStageChoice = {};
  // A persona saved under a renamed preset id (the Workspace Master was 'orchestrator') keeps its choice.
  const preset = cleanText(raw.presetId);
  const presetId = preset ? canonicalSessionValue(preset) : undefined;
  const model = cleanText(raw.model);
  const thinking = cleanText(raw.thinking);
  if (presetId) choice.presetId = presetId;
  if (model) choice.model = model;
  if (thinking) choice.thinking = thinking;
  if (raw.contextTier === 'default' || raw.contextTier === 'long_context') choice.contextTier = raw.contextTier;
  if (raw.contextLimit === null) choice.contextLimit = null;
  else if (typeof raw.contextLimit === 'number' && Number.isSafeInteger(raw.contextLimit) && raw.contextLimit > 0) choice.contextLimit = raw.contextLimit;
  return Object.keys(choice).length ? choice : undefined;
}

/**
 * Cleans a saved `stageSettings` map. Names are not checked against the stages that exist now: a custom
 * stage may be removed and come back, and a stage nobody runs does no harm. A choice saved under a stage's old name
 * counts for its current name (a stage that was renamed); when both are present the current name wins.
 */
export function sanitizeStageSettings(value: unknown): OpenSpecStageSettings {
  const out: OpenSpecStageSettings = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  const entries = Object.entries(value as Record<string, unknown>);
  const saved = new Set(entries.map(([name]) => name));
  for (const [rawName, item] of entries) {
    const name = canonicalStageName(rawName);
    if (rawName !== name && saved.has(name)) continue;
    const choice = name.length <= 120 ? sanitizeStageChoice(item) : undefined;
    if (choice) out[name] = choice;
  }
  return out;
}

/** The workspace's field wins over the global one; a field neither sets stays absent. */
export function stageChoice(name: string, global: OpenSpecStageSettings | null | undefined, scope: OpenSpecStageSettings | null | undefined): OpenSpecStageChoice {
  return { ...sanitizeStageChoice(global?.[name]), ...sanitizeStageChoice(scope?.[name]) };
}

export interface SkillLike {
  name: string;
  origin: AssetOrigin;
  disabled?: boolean;
}

/** A skill can run a stage when it belongs to OpenSpec (its name says so) or comes from the folder itself. */
export const stageSkillCandidates = <T extends SkillLike>(skills: T[]): T[] =>
  skills.filter((skill) => !skill.disabled && (/openspec/i.test(skill.name) || skill.origin === 'project'));

/**
 * The skill that runs a stage. First match wins: the saved choice for this
 * folder ('' means "plain session"), then a skill whose name has the stage
 * word (the folder's own before the rest), then OpenSpec's own name.
 */
export function resolveStageSkill<T extends SkillLike>(stage: StageDef, skills: T[], saved?: string | null): { skill: T | null; matchedBy: string | null; plain: boolean } {
  if (saved === '') return { skill: null, matchedBy: 'your choice: plain session', plain: true };
  const enabled = skills.filter((skill) => !skill.disabled);
  const chosen = saved ? enabled.find((skill) => skill.name === saved) : undefined;
  if (chosen) return { skill: chosen, matchedBy: 'your choice', plain: false };
  const pool = stageSkillCandidates(skills);
  for (const word of stage.words) {
    const hit = pool
      .filter((skill) => skill.name.toLowerCase().includes(word))
      .sort((a, b) => Number(b.origin === 'project') - Number(a.origin === 'project') || a.name.localeCompare(b.name))[0];
    if (hit) return { skill: hit, matchedBy: `name has "${word}"`, plain: false };
  }
  const own = stage.own ? pool.find((skill) => skill.name === stage.own) : undefined;
  if (own) return { skill: own, matchedBy: 'OpenSpec name', plain: false };
  const bundled = stage.bundled ? enabled.find((skill) => skill.name === stage.bundled) : undefined;
  return bundled ? { skill: bundled, matchedBy: 'ships with howlness', plain: false } : { skill: null, matchedBy: null, plain: false };
}

// ---------- prompts ----------

export type StageVars = Record<string, string>;

export const DEFAULT_TARGET_REPOS = 'the repos picked for this change (its Code row)';

/**
 * Whether a stage works in the change's code repos: it says so in its prompt
 * (`{target repos}`). Those are the stages a change needs a repo picked for;
 * Propose, Review and Open PR handle the store's own files instead.
 */
export const stageNeedsRepos = (stage: { task?: string; context?: string }): boolean => /\{target repos\}/.test(`${stage.task ?? ''} ${stage.context ?? ''}`);

/** What the template fields stand for. */
export function stageVariables(input: {
  change: StageChange | null;
  name: string;
  title?: string | null;
  skill?: { name: string } | null;
  branch?: string | null;
  /**
   * The branch the store folder is on (target repos, Phase 4.1). Given (even
   * empty) means `branch` is the change's own: the prompt then says whether
   * the folder must switch to it, or nothing when the folder has no branch.
   */
  folderBranch?: string | null;
  targetRepos?: string | null;
  store?: string | null;
  /** A per-change folder under the data dir for files that must stay out of the repos (Local env, SonarQube). */
  envFolder?: string | null;
  /** The per-change folder the reporting checks write into: Code review one file per repo, E2E Validation `e2e.md` (Phase 5.5). */
  reviewFolder?: string | null;
}): StageVars {
  const tasks = input.change?.tasks;
  const left = tasks ? tasks.total - tasks.done : 0;
  return {
    change: input.name,
    'change title': input.title && input.title !== input.name ? input.title : '',
    'tasks left': String(left),
    skill: input.skill?.name ?? '',
    branch: input.branch ?? '',
    'target repos': input.targetRepos?.trim() || DEFAULT_TARGET_REPOS,
    store: input.store ?? '',
    'env folder': input.envFolder ?? '',
    'review folder': input.reviewFolder ?? '',
    ...(input.folderBranch !== undefined ? { 'folder branch': input.folderBranch ?? '' } : {}),
  };
}

export const fillTemplate = (template: string, vars: StageVars): string =>
  String(template).replace(/\{([^{}]+)\}/g, (match, key: string) => (key in vars ? vars[key]! : match));

const promptHead = (skill: { name: string } | null | undefined, vars: StageVars, picked: boolean): string => {
  const subject = `change ${vars.change}${vars['change title'] ? ` ("${vars['change title']}")` : ''}`;
  return skill && !picked ? `Use the ${skill.name} skill for ${subject}.` : `Work on ${subject}.`;
};

const branchLine = (stage: StageDef, vars: StageVars): string => {
  if (!vars.branch || !stage.branch) return '';
  const here = vars['folder branch'];
  // The folder is not on a branch (not a git repo, or detached): the target repos carry the branch.
  if (here === '') return '';
  if (!here || here === vars.branch) return `\nThis folder is on branch ${vars.branch}: work on that branch and do not create another one.`;
  return `\nThe change's branch is ${vars.branch}; this folder is on ${here}. Before you commit here, switch to ${vars.branch} `
    + '(create it from the default branch when it does not exist). Do not create another branch.';
};

/**
 * The full prompt of a stage: which change (and skill), then the stage's task.
 * With `picked` the skill is forced on the session (its prompt names it), so
 * the first line does not name it again.
 */
export function composeStagePrompt(stage: StageDef, input: { template?: string | null; skill?: { name: string } | null; vars: StageVars; picked?: boolean; asks?: boolean }): string {
  const raw = input.template ?? stage.task;
  // A headless session has no ask_user: the same question goes in the reply.
  const template = input.asks === false ? raw.replace('Ask the open questions with ask_user', 'Ask the open questions in your reply') : raw;
  const body = fillTemplate(template, input.vars);
  // The branch is part of the set-up, so the agent hears about it even when an edited template leaves it out.
  const tells = !/\{branch\}/.test(template);
  return `${promptHead(input.skill, input.vars, input.picked ?? false)}\n${body}${tells ? branchLine(stage, input.vars) : ''}`;
}

/**
 * Why a stage would repeat work, or null: its step is already done, or the
 * change already has sessions of it. Such a stage gets a follow-up prompt.
 */
export function stageFollowUp(name: string, change: StageChange | null, sessions = 0): StageFollowUp | null {
  const done = actionRevisitable(name, change);
  if (!done && !(sessions > 0)) return null;
  const parts = [
    done ? `${name} is already done for this change` : null,
    sessions > 0 ? `${sessions} earlier ${name} session${sessions === 1 ? '' : 's'} exist${sessions === 1 ? 's' : ''}` : null,
  ].filter(Boolean);
  return { done, sessions, reason: parts.join(', and ') };
}

/** The prompt of a stage that already ran: only the context, so the agent does not start over. */
export function composeFollowUpPrompt(stage: StageDef, input: { skill?: { name: string } | null; vars: StageVars; followUp: StageFollowUp; picked?: boolean }): string {
  const context = stage.context ? ` ${fillTemplate(stage.context, input.vars)}` : '';
  return `${promptHead(input.skill, input.vars, input.picked ?? false)}\n${stage.name} already ran: ${input.followUp.reason}. `
    + `Read what is on disk and continue from it; do not start over.${context}${branchLine(stage, input.vars)}`;
}

// ---------- the engine's view of a change ----------

/** A session waiting on a question is still mid-turn (`running`), but for the user it waits on them. */
export const stateKind = (session: SessionSummary): string => (session.hasQuestions && (session.state === 'running' || session.state === 'needs') ? 'needs' : session.state);

/** Stage info for the settings panel. */
export function stageInfos(stages: StageDef[] = STAGES): StageInfo[] {
  return visibleStages(stages).map((stage) => ({
    name: stage.name, step: stage.step, kind: stage.kind, tier: stage.tier, presetId: stage.preset ?? null, template: stage.task,
    custom: stage.custom ?? null, check: !!stage.check, icon: stage.icon ?? null,
  }));
}

/** A session that ended its turn well: not working, not waiting for the user, not failed or stopped. */
export const stageFinished = (session: SessionSummary): boolean => {
  const kind = stateKind(session);
  return kind !== 'running' && kind !== 'needs' && kind !== 'error' && kind !== 'interrupted';
};

/**
 * The stage names a session works on: its own stage, and for a Checks session (CHECKS_STAGE) also each check it runs,
 * so a check that runs inside it counts as running for the buttons, the strip and the clashes.
 */
export const sessionStages = (session: Pick<SessionSummary, 'openspec'>): string[] => {
  const stage = session.openspec?.stage;
  if (!stage) return [];
  return stage === CHECKS_STAGE ? [stage, ...(session.openspec?.checks ?? [])] : [stage];
};

/** One stage item per stage a session works on (see `sessionStages`); a session without a stage gives one item with none. */
export const stageItemsOf = (sessions: SessionSummary[]): StageItem[] =>
  sessions.flatMap((session): StageItem[] => {
    const names = sessionStages(session);
    const kind = stateKind(session);
    return names.length ? names.map((stage) => ({ sessionId: session.id, stage, kind })) : [{ sessionId: session.id, stage: null, kind }];
  });

/** A Sync session has finished: the change is past its code checks and a re-run Review, so Archive is next (the Checks strip still shows their real state). */
export const hasSynced = (sessions: SessionSummary[]): boolean =>
  sessions.some((session) => session.openspec?.stage === 'Sync' && stageFinished(session));

/**
 * The Next button for what `nextAction` chose, from the stage buttons: it can start when its stage can, or, for
 * checks, when one of them can; otherwise it carries the first reason that one waits.
 */
export function nextOf(raw: { name: string; text: string; checks?: string[] }, actions: StageAction[]): StageNext {
  // A run of several checks can start when one of them can.
  const named = raw.checks ?? [raw.name];
  const own = actions.filter((action) => named.includes(action.name));
  const enabled = own.some((action) => action.enabled);
  return {
    name: raw.name,
    text: raw.text,
    enabled,
    waitText: enabled ? null : own.find((action) => action.waitText)?.waitText ?? null,
    ...(raw.checks ? { checks: raw.checks } : {}),
  };
}

/**
 * Everything the change detail needs about its stages, computed from the
 * change and its tagged sessions: buttons, the Next action, step activity.
 */
export function stageView(change: StageChange, sessions: SessionSummary[], stages: StageDef[] = STAGES, queued: string[] = [], checkStates?: CheckState[]): {
  actions: StageAction[];
  next: StageNext | null;
  activity: StepActivity[];
  reviewGate: string | null;
} {
  const live = sessions.filter((session) => !session.archivedAt);
  // A change's Change Master thinks about the change; it does not work on a step. A Checks session works on each check it runs.
  const items = stageItemsOf(live.filter((session) => !(session.kind === 'workspace-master' && !session.openspec?.stage)));
  const runs = stageRuns(items);
  // `queued` is what an older caller still passes; checks no longer wait for each other.
  const busyNames = new Set([...runs.keys(), ...queued]);
  const checks = checkStageNames(stages);
  const latest = latestStageSessions(sessions.map((session) => ({
    sessionId: session.id,
    stage: session.openspec?.stage ?? null,
    at: Date.parse(session.updatedAt) || 0,
    archived: !!session.archivedAt,
  })));
  const counts = new Map<string, number>();
  for (const session of live) {
    const stage = session.openspec?.stage;
    if (stage) counts.set(stage, (counts.get(stage) ?? 0) + 1);
  }
  const actions: StageAction[] = visibleStages(stages).map((stage) => {
    const busy = actionClashes(stage.name, busyNames, checks);
    const enabled = actionEnabled(stage.name, change, busy, stages);
    const running = runs.get(stage.name);
    const last = latest.get(stage.name);
    let waitText: string | null = null;
    if (!enabled) {
      if (change.allDone) waitText = 'the change is archived';
      else if (running) waitText = `${stage.name} is already running`;
      else if (queued.includes(stage.name)) waitText = `${stage.name} is queued: it starts when the check before it finishes`;
      else if (busy) waitText = clashText(stage.name, busyNames, checks);
      else waitText = actionWaitText(stage.name, change, stages);
    }
    return {
      name: stage.name,
      step: stage.step,
      kind: stage.kind,
      icon: stage.icon ?? null,
      enabled,
      waitText,
      running: running ? { sessionId: running.sessionId, state: running.kind === 'needs' ? 'needs' : 'running' } : null,
      lastRun: last ? { sessionId: last.sessionId, at: new Date(last.at).toISOString() } : null,
      followUp: stageFollowUp(stage.name, change, counts.get(stage.name) ?? 0),
    };
  });
  const synced = hasSynced(sessions);
  const nextRaw = nextAction(change, { checks: checkStates, synced });
  const next: StageNext | null = nextRaw ? nextOf(nextRaw, actions) : null;
  const activity: StepActivity[] = [...stepActivity(items, change, stages)].map(([index, item]) => ({
    step: STEP_NAMES[index]!,
    state: item.kind === 'needs' ? 'needs' : 'running',
    sessionId: item.sessionId,
    stage: item.stage,
  }));
  return { actions, next, activity, reviewGate: reviewGate(change) };
}
