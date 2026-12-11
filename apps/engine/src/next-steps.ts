import {
  MAX_NEXT_STEPS,
  defaultNextLabel,
  isHttpUrl,
  parseNextAction,
  resolveNextAction,
  type NextAction,
  type NextStepItem,
} from '@howlness/protocol';

/**
 * Turns what the model passed to `suggest_next_steps` into the steps the UI shows: every step becomes a typed
 * action checked against the registry (`packages/protocol/src/next-actions.ts`). Steps in the older shape
 * (`prompt` + `kind` here/session/open) are converted, so existing prompts keep working. A bad step is dropped
 * and named in `errors`, which go back to the model as the tool result.
 */
export function normalizeNextSteps(
  raw: unknown,
  options: { sessionExists?: (id: string) => boolean } = {},
): { steps: NextStepItem[]; errors: string[] } {
  const steps: NextStepItem[] = [];
  const errors: string[] = [];
  const list = Array.isArray(raw) ? raw : [];
  list.forEach((entry, index) => {
    const at = `step ${index + 1}`;
    if (steps.length >= MAX_NEXT_STEPS) {
      errors.push(`${at}: only ${MAX_NEXT_STEPS} steps are shown, the rest was dropped`);
      return;
    }
    if (!entry || typeof entry !== 'object') {
      errors.push(`${at}: must be an object`);
      return;
    }
    const step = entry as Record<string, unknown>;
    const candidate = step.action ?? legacyAction(step);
    const parsed = parseNextAction(candidate);
    if (!parsed.ok) {
      errors.push(`${at}: ${parsed.error}`);
      return;
    }
    const missing = unknownSession(parsed.action, options.sessionExists);
    if (missing) {
      errors.push(`${at}: no session "${missing}" in this workspace (use the ids from your state)`);
      return;
    }
    const label = typeof step.label === 'string' && step.label.trim() ? step.label.trim().slice(0, 60) : defaultNextLabel(parsed.action);
    steps.push({ label, prompt: describe(parsed.action), action: parsed.action });
  });
  return { steps, errors };
}

/** The older untyped shape as an action: `here` sends the prompt, `session` starts one, `open` opens the target. */
function legacyAction(step: Record<string, unknown>): unknown {
  const prompt = typeof step.prompt === 'string' ? step.prompt : '';
  if (step.kind === 'open') return { kind: 'open_url', url: typeof step.target === 'string' ? step.target : prompt };
  if (step.kind === 'session') return { kind: 'start_session', prompt, title: typeof step.label === 'string' ? step.label : undefined };
  return { kind: 'send_prompt', prompt };
}

function unknownSession(action: NextAction, exists?: (id: string) => boolean): string | null {
  if (!exists) return null;
  if ((action.kind === 'open_session' || action.kind === 'send_message') && !exists(action.session_id)) return action.session_id;
  return null;
}

/** The tooltip of a step: what a click will do, in words. */
function describe(action: NextAction): string {
  const effect = resolveNextAction(action);
  switch (effect.type) {
    case 'message': return effect.text;
    case 'session': return `New session: ${effect.prompt}`;
    case 'stage': return `Start the ${effect.stage} stage${effect.change ? ` of ${effect.change}` : ''} in a new session`;
    case 'open_session': return 'Open the session';
    case 'message_session': return `Message the session: ${effect.text}`;
    case 'open_url': return isHttpUrl(effect.url) ? effect.url : '';
  }
}
