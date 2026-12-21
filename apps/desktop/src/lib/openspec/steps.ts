import type { ChangeSummary, OpenSpecStep, StageAction } from '@howlness/protocol';

/**
 * The step rail of a change after the legacy tool's Stepper: Propose, Apply
 * and Archive, each with its state, a short line (done, 96/97 tasks, ready
 * to archive…) and the other actions of its own step in a menu.
 */

export const STEPS: OpenSpecStep[] = ['Propose', 'Apply', 'Archive'];

export type StepState = 'done' | 'current' | 'todo';

/** What the engine tells about a change that the rail needs (a `ChangeSummary` or a `ChangeDetail`). */
export type StepInput = Pick<ChangeSummary, 'stepIndex' | 'archived' | 'label' | 'tasks'> & { artifacts?: Array<{ id: string; present: boolean }> };

export function stepState(change: Pick<ChangeSummary, 'stepIndex' | 'archived'>, index: number): StepState {
  if (change.archived || index < change.stepIndex) return 'done';
  return index === change.stepIndex ? 'current' : 'todo';
}

/** The line under a step's name. */
export function stepSub(change: StepInput, index: number): string {
  const state = stepState(change, index);
  if (state === 'done') return 'done';
  if (state === 'current') return STEPS[index] === 'Apply' && change.tasks ? `${change.tasks.done}/${change.tasks.total} tasks` : change.label.toLowerCase();
  const verified = change.artifacts?.some((artifact) => artifact.id === 'verify' && artifact.present) ?? false;
  if (STEPS[index] === 'Archive' && (verified || /ready to archive/i.test(change.label))) return 'ready to archive';
  return index === 0 ? 'not started' : `after ${STEPS[index - 1]}`;
}

/**
 * The code checks have their own section (Checks), so the step menus leave them out, as the legacy tool's `stepItems` does.
 * `checks` adds the check stages the Checks strip lists beyond the built-in ones (custom stages). Local env and Feature
 * env stay in the Apply menu: The legacy tool starts Local env from a button of its Code block, but howlness's Local env section
 * only shows once env.json exists, so the menu is the one place that can start them.
 */
export const OWN_SECTIONS = ['E2E Validation', 'Code review', 'Code quality', 'SonarQube'];

/**
 * The actions of a step for its ⋯ menu: the step's own action first — also when it is the Next one, since the menu is
 * where an already running stage is opened — then the others, without the Next action and without the ones that have a
 * section of their own (Checks). The Archive step keeps the stage order instead: Sync comes before Archive.
 */
export function menuActions(actions: StageAction[], step: OpenSpecStep, next: string | null | undefined, checks: string[] = []): StageAction[] {
  const kept = actions.filter((action) => action.step === step && (action.name === step || action.name !== next) && !OWN_SECTIONS.includes(action.name) && !checks.includes(action.name));
  if (step === 'Archive') return kept;
  const own = kept.filter((action) => action.name === step);
  return [...own, ...kept.filter((action) => action.name !== step)];
}

/** The hint on the right of a menu entry: what it is doing, that it can be run again, or why it cannot start. */
export function actionHint(action: StageAction): string {
  if (action.running) return action.running.state === 'needs' ? 'needs you' : 'working';
  if (!action.enabled) return action.waitText ?? 'not available yet';
  return action.followUp ? 'again' : '';
}
