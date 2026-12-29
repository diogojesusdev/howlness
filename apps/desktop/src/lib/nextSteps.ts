import {
  builtinCheck,
  NEXT_ACTION_SPECS,
  OPENSPEC_STAGE_ACTIONS,
  parseNextAction,
  resolveNextAction,
  type NextAction,
  type NextEffect,
  type NextStepItem,
} from '@howlness/protocol';
import type { IconName } from './icons';

/**
 * What clicking a next step does. A step carries a typed `action` (checked again here, so a stored or hand-edited
 * item can never do more than the registry allows); steps saved before actions existed carry a free `prompt` and
 * `kind`, which map onto the same effects.
 */
export interface StepPlan {
  effect: NextEffect | null;
  icon: IconName;
  /** Why the step cannot run (an invalid stored action). */
  problem?: string;
}

function legacyAction(step: NextStepItem): NextAction | null {
  if (step.kind === 'open') return step.target ? { kind: 'open_url', url: step.target } : null;
  if (step.kind === 'session') return { kind: 'start_session', prompt: step.prompt, title: step.label };
  return { kind: 'send_prompt', prompt: step.prompt };
}

/**
 * The code checks a stage step stands for, or null for an ordinary stage. A check has no session of its own (ADR-0090):
 * it runs in the change's Checks session, so its step starts that instead of a stage draft.
 */
export function checksOfStage(effect: Extract<NextEffect, { type: 'stage' }>): string[] | null {
  if (effect.checks?.length) return effect.checks;
  return builtinCheck(effect.stage) || effect.stage === OPENSPEC_STAGE_ACTIONS.openspec_sonarqube ? [effect.stage] : null;
}

export function planStep(step: NextStepItem): StepPlan {
  const parsed = step.action ? parseNextAction(step.action) : null;
  const action = parsed ? (parsed.ok ? parsed.action : null) : legacyAction(step);
  if (!action) return { effect: null, icon: 'arrow-right' as const, problem: parsed && !parsed.ok ? parsed.error : 'This step has no action.' };
  const reparsed = parseNextAction(action);
  if (!reparsed.ok) return { effect: null, icon: 'arrow-right', problem: reparsed.error };
  return { effect: resolveNextAction(reparsed.action), icon: NEXT_ACTION_SPECS[reparsed.action.kind].icon as IconName };
}

/** Where a step runs, for the small tag beside its label. */
export function stepScope(effect: NextEffect, sessionChange?: string): string {
  switch (effect.type) {
    case 'message':
      return 'this session';
    case 'session':
      return ['new session', effect.preset, effect.worktree ? 'worktree' : ''].filter(Boolean).join(' · ');
    case 'stage':
    case 'stage_next':
    case 'open_change': {
      const change = effect.change ?? sessionChange;
      return change ? `opens ${change}` : 'opens the change';
    }
    case 'open_session':
    case 'message_session':
      return 'another session';
    case 'open_url':
      return 'link';
    case 'relink_services':
      return 'k8s env';
    case 'mark_deployed':
      return 'manual deploy';
    case 'capability':
      return 'setting';
  }
}

/**
 * The selection after a click on `label`: a click toggles the step, and picking one step clears the other selected
 * steps of its group, because steps that share a group are options of one decision, never a set.
 */
export function toggleStepSelection(steps: NextStepItem[], selected: ReadonlySet<string>, label: string): Set<string> {
  const next = new Set(selected);
  if (next.has(label)) {
    next.delete(label);
    return next;
  }
  next.add(label);
  const group = steps.find((step) => step.label === label)?.group;
  if (!group) return next;
  for (const step of steps) if (step.label !== label && step.group === group) next.delete(step.label);
  return next;
}

/** The card's header: what the steps are, so a request for a setting does not read as a suggestion. */
export function nextStepsTitle(steps: NextStepItem[]): string {
  return steps.length > 0 && steps.every((step) => step.action?.kind === 'capability') ? 'Needs your OK' : `Next steps · ${nextStepsHint(steps)}`;
}

/** How the card's header says what a click picks: one of one group's options, one per group, or any number. */
export function nextStepsHint(steps: NextStepItem[]): string {
  const groups = new Set(steps.map((step) => step.group).filter(Boolean));
  if (groups.size === 0) return 'pick one or more';
  return groups.size === 1 && steps.every((step) => !!step.group) ? 'pick one' : 'one per group';
}

/** The "new session" effect of a Next Steps step. */
export type NextSessionEffect = Extract<NextEffect, { type: 'session' }>;

export interface NextSessionStart {
  payload: { prompt: string; title: string; model?: string; presetId?: string; worktree?: true };
  options: { inheritPicks: false; launchedBy: string | null };
}

/**
 * What a Next Steps "new session" step asks the store to start: launched by the session that proposed the step, and
 * inheriting none of the viewed session's picks (so a Workspace Master's step never makes a workspace-master preset
 * session): the step's own preset and model, or the engine's defaults, nothing more.
 */
export function nextSessionStart(effect: NextSessionEffect, stepLabel: string, launchedBy: string | null): NextSessionStart {
  return {
    payload: {
      prompt: effect.prompt,
      title: effect.title ?? stepLabel,
      ...(effect.model ? { model: effect.model } : {}),
      ...(effect.preset ? { presetId: effect.preset } : {}),
      ...(effect.worktree ? { worktree: true } : {}),
    },
    options: { inheritPicks: false, launchedBy },
  };
}

/** Runs one Next Steps "new session" effect through the store, launched by the session showing the steps. */
export async function startNextSession(
  host: { sessionId: string | null; createSession: (payload: NextSessionStart['payload'], options: NextSessionStart['options']) => Promise<void> },
  effect: NextSessionEffect,
  stepLabel: string,
): Promise<void> {
  const { payload, options } = nextSessionStart(effect, stepLabel, host.sessionId);
  await host.createSession(payload, options);
}

export interface SelectionPlan {
  /** One prompt for this session: the message-style steps in order (a single one is sent as it is), or null. */
  message: string | null;
  /** Every other step, each with its own effect (a new session, a stage, a navigation, a link). */
  others: Array<{ step: NextStepItem; effect: NextEffect }>;
  /** Steps that cannot run (invalid stored action). */
  skipped: NextStepItem[];
}

/**
 * What "Run selected" does with several steps: the ones that talk to this session (check, commit, PR, prompt) are
 * merged into one ordered prompt, because separate messages would queue as turns of their own and could run out of
 * order; every other step starts its own session or navigates, one after another.
 */
export function planSelection(steps: NextStepItem[]): SelectionPlan {
  const texts: string[] = [];
  const others: SelectionPlan['others'] = [];
  const skipped: NextStepItem[] = [];
  for (const step of steps) {
    const { effect } = planStep(step);
    if (!effect) skipped.push(step);
    else if (effect.type === 'message') texts.push(effect.text);
    else others.push({ step, effect });
  }
  const message = texts.length === 0 ? null
    : texts.length === 1 ? texts[0]!
      : `Do these ${texts.length} things in order, one after the other. If one fails, stop there and tell me instead of going on:\n${texts.map((text, index) => `${index + 1}. ${text}`).join('\n')}`;
  return { message, others, skipped };
}
