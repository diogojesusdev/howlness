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
