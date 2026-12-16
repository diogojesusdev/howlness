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
import { MAI_ARTIFACTS } from './parse.js';

/**
 * The stages of an OpenSpec change: which ones exist, when each can start,
 * which skill runs it and the prompt it starts with. Ported from MAI
 * Workstation's `public/js/openspecStages.js` (PBI, Jira, Figma, Java and
 * SonarQube specifics dropped). Pure: nothing here touches the disk or the
 * sessions; the runner and the routes feed it data.
 *
 * Only these stages start a session. Clarify and Design happen inside Propose,
 * Verify inside Apply. Review runs in the Propose step too, but always in a new
 * session: the change is judged without the context that wrote it. Code review
 * and Code quality run in the Apply step: Code review starts on the
 * `code-reviewer` preset, which is asked not to change the code; Code quality fixes what it finds,
 * uncommitted. Open PR runs on the `pr-description` skill that ships with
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
    task: 'Read what {change} is about and the specs and code it touches. If openspec/changes/{change} does not exist yet, create it (`openspec new change {change}`). '
      + 'Before writing anything, ask me every open question, and every place where the request and the code disagree: one at a time with ask_user, with choices, until all are answered. Record my answers in the change.\n'
      + 'Then write the artifacts of {change} in the order its schema asks for, up to the design (when the schema has a review, the tasks come after it).\n'
      + 'Finally record the code repos this change touches with the `openspec_repos` tool (`action: "set"`), but only the ones you know with confidence, from our discussion and the code, that must be changed to implement THE CHANGE (not a repo that merely blocks it, relates to it or is read). '
      + 'Take candidates from REPOS.md: they are almost always a subset of it. Ask me when you are unsure about a repo. Keep an "Affected repos" section in proposal.md in step with it, one `owner/name` per bullet, so the change reads on its own. '
      + 'When the change depends on another pull request (one that must merge or release first), track it with the `openspec_related_pr_add` tool so the progress sidebar shows its state.',
    context: 'Its proposal, design and delta specs are in openspec/changes/{change}.',
  },
  {
    name: 'Review', step: 'Propose', kind: 'run', words: ['review'], own: 'openspec-review', tier: 'strong', branch: true,
    task: 'This session is a fresh context on purpose: judge {change} only from what is on disk, not from the session that wrote it.\n'
      + 'Read its proposal, design and delta specs critically. Check them against the existing specs and the code they touch. '
      + 'Write review.md with your findings, blocking ones first, and fix the blocking ones in the artifacts. Ask me about anything that needs my decision, one question at a time, with choices.\n'
      + 'End review.md with a `VERDICT: APPROVE | APPROVE_WITH_CHANGES | REVISE` line and a `CHANGES_APPLIED: yes | no | n/a` line, and keep them true.\n'
      + 'Then write the remaining planning artifacts of {change} (such as test-plan.md and tasks.md) in the order its schema asks for. Do not write code. '
      + 'Apply unlocks when tasks.md exists and the verdict is APPROVE (or APPROVE_WITH_CHANGES with CHANGES_APPLIED: yes).',
    context: 'Its review.md and tasks.md are in openspec/changes/{change}.',
  },
  {
    name: 'Open PR', step: 'Propose', kind: 'extra', words: ['open-pr', 'pr-description'], bundled: 'pr-description', tier: 'normal', branch: true, icon: '🔀',
    task: 'Open the pull request of {change} from this folder, on branch {branch}. Check the branch for an open pull request first (`gh pr list --head {branch}`): update it instead of opening another.\n'
      + 'Commit the change\'s OpenSpec files (openspec/changes/{change}) on {branch} and push it; when this folder is on another branch, switch to {branch} first (create it from the default branch when it does not exist) and never commit to the default branch. '
      + 'Then create the pull request into the default branch with `gh`, with a title and description written from the real diff. Ask me for anything you cannot find; do not guess. Do not force-push. Finish with the pull request link.',
    context: 'Its OpenSpec files are in openspec/changes/{change}, on branch {branch}. Check the branch for an open pull request first: update it instead of opening another.',
  },
  {
    name: 'Apply', step: 'Apply', kind: 'run', words: ['apply'], own: 'openspec-apply-change', tier: 'normal', branch: true,
    task: 'Apply the {tasks left} remaining tasks in tasks.md of {change}, one at a time. Tick each when done (`- [x]`) and verify it against the specs.\n'
      + 'The code is in {target repos}. Ask me before a task that is ambiguous, and before you push. If a task shows that another repo must be edited to implement the change, add it with the `openspec_repos` tool (`action: "add"`); remove a repo you added when the change no longer needs it. Only repos the change itself edits count, not ones that merely block it. When the change turns out to depend on another pull request, track it with `openspec_related_pr_add` (and `openspec_related_pr_remove` for one you added that no longer applies).\n'
      + `You are the orchestrator: you ask me questions, tick tasks.md, run git and verify. Do not write the code yourself. Delegate it to the \`${DEVELOPER_PRESET}\` agent with the task tool `
      + `(preset \`${DEVELOPER_PRESET}\`; when your task tool has no such agent, use its general coding agent), one task or one small group of related tasks per call. `
      + 'It does not see this conversation, so give it the task text, the folder to work in, the relevant specs and design, my answers so far, and what to run to test. '
      + 'It cannot commit, push or open pull requests: never delegate those. Read its report, check the result against the specs, then tick the task.\n'
      + `For Java code (.java files), tell it to follow the ${JAVA_SKILL} skill; not for other languages.`,
    context: 'The tasks are in openspec/changes/{change}/tasks.md ({tasks left} left). The code is in {target repos}.',
  },
  {
    name: 'Update change', step: 'Apply', kind: 'run', words: ['update-change', 'update'], own: 'openspec-update-change', tier: 'normal', branch: true,
    task: 'Update {change} with what changed: adjust the proposal, design, specs and tasks, and keep them consistent, and keep the code repos of the change (`openspec_repos`) in step: add a repo that must now be edited to implement it, remove one you added that is no longer needed. If my notes below do not say what changed, ask me.',
    context: 'The proposal, design, specs and tasks are in openspec/changes/{change}.',
  },
  {
    name: 'Code review', step: 'Apply', kind: 'run', words: ['code-review'], preset: CODE_REVIEW_PRESET, tier: 'strong', branch: true, check: true, icon: '🔍',
    task: 'Review the code written for {change}. This session is a fresh context on purpose: judge the code only from what is on disk, not from the session that wrote it.\n'
      + 'The code is in {target repos}. Review its branch against the default branch, with commits and uncommitted changes. '
      + 'Write your review of each repo to its own Markdown file in {review folder}, named after the repo\'s short name (`widgets.md` for `acme/widgets`; '
      + 'the folder\'s own name when the code is in this folder), replacing an older file of the same name. That folder is outside every repo: it is the only place you write. '
      + 'Also check the code against the proposal, design, delta specs and tasks of {change}.\n'
      + 'Do not change any code. Report your findings, blocking ones first, each with its file and line, and say what you could not verify.\n'
      + `For Java code (.java files), also check the new code against the ${JAVA_SKILL} skill and report violations by rule ID; not for other languages.`,
    context: 'The code is in {target repos}. Write the review of each repo to {review folder}/<repo short name>.md again, replacing the older file.',
  },
  {
    name: 'Code quality', step: 'Apply', kind: 'run', words: ['code-quality'], tier: 'normal', branch: true, check: true, icon: '✨',
    task: 'Check the code quality of the code written for {change} and fix what you find. The code is in {target repos}.\n'
      + 'In each repo, look only at what the branch changes against the default branch, committed or not. Run the repo\'s own linters, formatters, '
      + 'static analysis and tests (as its README, build files or CI define them) and fix every problem the change introduced. Follow each repo\'s own conventions.\n'
      + 'Keep behaviour the same, keep fixes inside the changed code, and run the tests again. Leave the fixes uncommitted so I can review them: '
      + 'do not commit, push or open a pull request. Finish with what you fixed per repo, and what you left and why.\n'
      + `For Java code (.java files), use the ${JAVA_SKILL} skill and fix every violation in the new code. Do not apply it to UI code (TypeScript, HTML, CSS) or other languages: follow their repo's own conventions.`,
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
  { name: 'Apply', actions: ['Apply', 'Update change', 'Code review', 'Code quality'], extras: [] },
  { name: 'Archive', actions: ['Sync', 'Archive'], extras: [] },
];
export const STEP_NAMES: OpenSpecStep[] = STEPS.map((step) => step.name);

export const STAGE_VARIABLES = ['change', 'change title', 'tasks left', 'skill', 'branch', 'target repos', 'store', 'env folder', 'review folder'];

/** The task checklist matters while one of these runs. */
export const TASK_STAGES = ['Apply', 'Update change'];

export const stageByName = (name: string | null | undefined, stages: StageDef[] = STAGES): StageDef | null => stages.find((stage) => stage.name === name) ?? null;
/** Stages a user (or an orchestrator) can start now: hidden ones are left out. `stages` adds custom ones (custom.ts). */
export const visibleStages = (stages: StageDef[] = STAGES): StageDef[] => stages.filter((stage) => !stage.hidden);

/** The step index of a stage: the bar's own lists first, else the step a custom stage names. */
export const stepOfAction = (name: string | null | undefined, stages: StageDef[] = STAGES): number => {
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
 * A change as the stage rules see it. `step` follows MAI's fine-grained scale:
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
  /** Artifact ids in schema order; absent = MAI's tdd-workflow order. */
  artifacts?: string[];
}

const schemaHas = (change: StageChange, id: string) => (change.artifacts ?? MAI_ARTIFACTS).includes(id);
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
  const artifacts = input.artifacts ?? MAI_ARTIFACTS;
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
    case 'Code review':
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
 * Two sessions of one stage write the same files, Archive moves the change
 * folder away under any other session, and the code checks (`checks`) run one
 * at a time: a check can change the code another one is reading, which would
 * leave the check that finished first out of date. Everything else may run
 * side by side.
 */
export const actionClashes = (name: string, running: Set<string> | Map<string, unknown>, checks: string[] = checkStageNames()): boolean =>
  running.has(name)
  || (name === 'Archive' && running.size > 0)
  || (checks.includes(name) && checks.some((other) => other !== name && running.has(other)));

/** The names of the code checks among `stages`. */
export const checkStageNames = (stages: StageDef[] = STAGES): string[] => stages.filter((stage) => stage.check && !stage.hidden).map((stage) => stage.name);

/** Why a clashing `name` waits (for a tooltip or a 409), when it is not its own session that runs. */
export function clashText(name: string, running: Set<string> | Map<string, unknown>, checks: string[] = checkStageNames()): string {
  if (name === 'Archive') return 'waits until the other sessions of this change finish: it moves the change folder away under them';
  const other = checks.find((item) => item !== name && running.has(item));
  return other ? `waits until ${other} finishes: the checks run one at a time` : 'waits until the other sessions of this change finish';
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
    case 'Code review':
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

/** One line saying what a stage does next. */
export function nextStepText(stage: StageDef, change: StageChange): string {
  const left = change.tasks ? change.tasks.total - change.tasks.done : 0;
  switch (stage.name) {
    case 'Apply': return left > 0 ? `Apply the remaining ${left} task${left === 1 ? '' : 's'}` : 'Apply the tasks';
    case 'Propose': return 'Propose the change';
    case 'Review': return 'Review the change and write the tasks';
    case 'Open PR': return 'Open the pull request';
    case 'Update change': return 'Update the change';
    case 'Code review': return 'Review the code';
    case 'Code quality': return 'Check and fix the code quality';
    case 'Sync': return 'Sync the specs';
    default: return 'Archive the change';
  }
}

/** What the Next button needs to know besides the change's files. */
export interface NextFacts {
  /** The code checks and how each stands, when known: one that never ran or is out of date comes before Sync and Archive. */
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
 * are brought up to date before the change moves away.
 */
export function nextAction(change: StageChange | null, facts: NextFacts = {}): { name: string; text: string; checks?: string[] } | null {
  const index = nextStageIndex(change);
  if (index === null || !change) return null;
  const stage = STAGES[index]!;
  if (change.step === 4 && schemaHas(change, 'verify') && !present(change, 'verify')) return { name: 'Apply', text: 'Verify the change' };
  if (stage.name === 'Archive') {
    const pending = (facts.checks ?? []).filter(checkPending);
    if (pending.length) {
      const lead = pending.find((check) => check.running) ?? pending.find((check) => check.enabled) ?? pending[0]!;
      return { name: lead.name, text: pending.length === 1 ? `Run ${lead.name}` : 'Run code checks', checks: pending.map((check) => check.name) };
    }
    if (needsSync(change) && !facts.synced) return { name: 'Sync', text: nextStepText(STAGES[STAGES.findIndex((item) => item.name === 'Sync')]!, change) };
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
  const presetId = cleanText(raw.presetId);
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
 * stage may be removed and come back, and a stage nobody runs does no harm.
 */
export function sanitizeStageSettings(value: unknown): OpenSpecStageSettings {
  const out: OpenSpecStageSettings = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [name, item] of Object.entries(value as Record<string, unknown>)) {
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

export const DEFAULT_TARGET_REPOS = 'the repos picked for this change (its Code row; ask me when one is missing)';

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
  /** The per-change folder the Code review stage writes one review file per repo into (Phase 5.5). */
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
export function composeStagePrompt(stage: StageDef, input: { template?: string | null; skill?: { name: string } | null; vars: StageVars; picked?: boolean }): string {
  const template = input.template ?? stage.task;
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
    + `Do not redo it from the start: read what is on disk first.${context}${branchLine(stage, input.vars)}\nIf it is not clear what I want, ask me.`;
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
/**
 * The one check the CHECKS strip offers when both code checks exist: the fixer writes the code the verdict then reads, so
 * quality runs first and the review second, as one operation. It is a grouping of two stages, not a stage of its own.
 */
export const MERGED_CHECK = 'Code Review';
/** What the merged check was called before it was renamed: a name still sent by an older window or script maps to it. */
export const LEGACY_MERGED_CHECK = 'Code review & quality';
export const canonicalCheckName = (name: string): string => (name === LEGACY_MERGED_CHECK ? MERGED_CHECK : name);

/** The two stage names the merged check runs, quality first; null when the folder has not got both. */
export function mergedCheckStages(stages: StageDef[] = STAGES): [string, string] | null {
  const names = new Set(stages.filter((stage) => stage.check).map((stage) => stage.name));
  return names.has('Code quality') && names.has('Code review') ? ['Code quality', 'Code review'] : null;
}

export const stageFinished = (session: SessionSummary): boolean => {
  const kind = stateKind(session);
  return kind !== 'running' && kind !== 'needs' && kind !== 'error' && kind !== 'interrupted';
};

/**
 * The Next button for what `nextAction` chose, from the stage buttons: it can start when its stage can, or, for
 * checks, when one of them can; otherwise it carries the first reason that one waits.
 */
export function nextOf(raw: { name: string; text: string; checks?: string[] }, actions: StageAction[]): StageNext {
  // A check made of several stages is offered by its own name, but can start when one of its stages can.
  const pair = mergedCheckStages();
  const named = (raw.checks ?? [raw.name]).flatMap((name) => (name === MERGED_CHECK && pair ? [...pair] : [name]));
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
  // A change's change master thinks about the change; it does not work on a step.
  const items = live
    .filter((session) => !(session.kind === 'orchestrator' && !session.openspec?.stage))
    .map((session) => ({ sessionId: session.id, stage: session.openspec?.stage ?? null, kind: stateKind(session) }));
  const runs = stageRuns(items);
  // Checks waiting in a one-by-one run count as busy: the queue will start them.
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
  const synced = sessions.some((session) => session.openspec?.stage === 'Sync' && stageFinished(session));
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
