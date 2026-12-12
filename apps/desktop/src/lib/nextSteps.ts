import {
  NEXT_ACTION_SPECS,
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
  }
}

/** The text a step sends, for its "What will be sent" disclosure. */
export function stepPreview(step: NextStepItem, effect: NextEffect | null): string {
  if (effect?.type === 'message') return effect.text;
  if (effect?.type === 'session') return effect.prompt;
  return step.prompt;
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
