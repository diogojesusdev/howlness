import {
  MAX_NEXT_STEPS,
  NEXT_STEP_GROUP_MAX,
  NEXT_STEP_HINT_MAX,
  defaultNextLabel,
  describeCapabilityChange,
  isHttpUrl,
  isOpenSpecAction,
  nextActionKey,
  parseNextAction,
  resolveNextAction,
  type NextAction,
  type NextStepCandidate,
  type NextStepItem,
} from '@howlness/protocol';

/** Most steps the app pins in front of the model's own, from the change's state (`next-candidates.ts`). */
export const PINNED_STEPS_MAX = 2;

/**
 * Puts the change's top deterministic steps in front of the steps the model offered. The model's grouped steps (the
 * options of a question it asked) are kept whole, so pins only take the room they leave; a model step that does what a
 * pin does is dropped, and a pin that repeats one of the model's grouped options is not added.
 */
export function pinNextSteps(pins: NextStepCandidate[], steps: NextStepItem[], max = MAX_NEXT_STEPS): { steps: NextStepItem[]; pinned: NextStepItem[] } {
  const grouped = steps.filter((step) => step.group);
  const groupedKeys = new Set(grouped.filter((step) => step.action).map((step) => nextActionKey(step.action!)));
  const room = Math.max(0, Math.min(PINNED_STEPS_MAX, max - grouped.length));
  const pinned: NextStepItem[] = [];
  const keys = new Set<string>();
  for (const pin of pins) {
    if (pinned.length >= room) break;
    const key = nextActionKey(pin.action);
    if (keys.has(key) || groupedKeys.has(key)) continue;
    keys.add(key);
    pinned.push({ label: pin.label.slice(0, 60), hint: pin.reason.slice(0, NEXT_STEP_HINT_MAX), prompt: describe(pin.action), action: pin.action });
  }
  const rest = steps.filter((step) => step.group || !step.action || !keys.has(nextActionKey(step.action)));
  let free = max - pinned.length - grouped.length;
  const kept = rest.filter((step) => {
    if (step.group) return true;
    if (free <= 0) return false;
    free -= 1;
    return true;
  });
  return { steps: [...pinned, ...kept], pinned };
}

/**
 * Turns what the model passed to `suggest_next_steps` into the steps the UI shows: every step becomes a typed
 * action checked against the registry (`packages/protocol/src/next-actions.ts`). Steps in the older shape
 * (`prompt` + `kind` here/session/open) are converted, so existing prompts keep working. A bad step is dropped
 * and named in `errors`, which go back to the model as the tool result.
 */
export function normalizeNextSteps(
  raw: unknown,
  options: {
    sessionExists?: (id: string) => boolean;
    /** The OpenSpec context of the session: whether its folder uses OpenSpec, and the change it works on. */
    openspec?: () => { enabled: boolean; change: string | null };
    /** A regular session does its own work: a step that starts a new session is dropped (a lead may still offer it). */
    refuseNewSession?: boolean;
    /** False when the session has no request_capability tool (headless): it asks in its reply instead. */
    canRequest?: boolean;
    /** The session is the Workspace Master or a Change Master: a step that makes it run checks itself is dropped (ADR-0084). */
    lead?: boolean;
  } = {},
): { steps: NextStepItem[]; errors: string[] } {
  const steps: NextStepItem[] = [];
  const errors: string[] = [];
  const list = Array.isArray(raw) ? raw : [];
  list.forEach((entry, index) => {
    const at = `step ${index + 1}`;
    const where = `steps[${index}]`;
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
      errors.push(`${at}: ${parsed.error} (at ${step.action !== undefined ? `${where}.action` : where})`);
      return;
    }
    if (parsed.action.kind === 'capability') {
      errors.push(options.canRequest === false
        ? `${at}: capability steps are not shown; say in your reply which setting is needed and why`
        : `${at}: use request_capability to ask for a setting to be switched`);
      return;
    }
    if (parsed.action.kind === 'openspec_relink_services' || parsed.action.kind === 'openspec_mark_deployed') {
      errors.push(`${at}: ${parsed.action.kind} is made by the change's own state (the deploy rule), not proposed by you`);
      return;
    }
    if (options.refuseNewSession && parsed.action.kind === 'start_session') {
      errors.push(`${at}: starting a new session is for Workspace Masters; do the work in this session and offer a step that runs here (send_prompt, run_check, …)`);
      return;
    }
    const selfRun = options.lead ? leadSelfRunRefusal(parsed.action) : null;
    if (selfRun) {
      errors.push(`${at}: ${selfRun}`);
      return;
    }
    const refused = openSpecRefusal(parsed.action, options.openspec);
    if (refused) {
      errors.push(`${at}: ${refused}`);
      return;
    }
    const missing = unknownSession(parsed.action, options.sessionExists);
    if (missing) {
      errors.push(`${at}: no session "${missing}" in this workspace (use the ids from your state)`);
      return;
    }
    const label = typeof step.label === 'string' && step.label.trim() ? step.label.trim().slice(0, 60) : defaultNextLabel(parsed.action);
    const hint = typeof step.hint === 'string' ? step.hint.trim().slice(0, NEXT_STEP_HINT_MAX) : '';
    const group = typeof step.group === 'string' ? step.group.trim().slice(0, NEXT_STEP_GROUP_MAX) : '';
    steps.push({ label, ...(hint ? { hint } : {}), ...(group ? { group } : {}), prompt: describe(parsed.action), action: parsed.action });
  });
  return { steps, errors };
}

/**
 * A Master's own next-step button sends its text back to the Master as the user's next message, so a button worded
 * "run the checks" makes the Master run them (ADR-0084). Such a button is refused: the work goes to a session.
 */
const SELF_RUN_VERB = /\b(run|rerun|re-run|execute|launch|investigate|verify|verification|mark\b[^.]{0,40}\bcomplete|tick)\b/i;
const SELF_RUN_WORK = /\b(tests?|test suites?|e2e|end-to-end|playwright|vitest|jest|lint(?:er|ing)?|type-?checks?|builds?|checks?|verif(?:y|ication)|browser|ui checks?|tasks?)\b/i;
const DELEGATES = /\b(delegate|hand (?:it|this|that) (?:off )?to|message the|send it to|ask the [\w\s-]{0,30}session|(?:apply|propose|review|code review|code quality|e2e validation|update change) session)\b/i;
const LEAD_STEP_REMEDY = 'use a delegating action instead (openspec_apply, openspec_stage, openspec_code_review, openspec_code_quality, send_message to the worker session, or start_session)';

function leadSelfRunRefusal(action: NextAction): string | null {
  if (action.kind === 'run_check') return `a Master does not run checks itself: ${LEAD_STEP_REMEDY}`;
  if (action.kind !== 'send_prompt') return null;
  if (DELEGATES.test(action.prompt)) return null;
  if (SELF_RUN_VERB.test(action.prompt) && SELF_RUN_WORK.test(action.prompt)) {
    return `a send_prompt step runs in this session, and a Master never runs tests, checks or verification itself: ${LEAD_STEP_REMEDY}, or word the prompt as a request to delegate to the matching session`;
  }
  return null;
}

/** The older untyped shape as an action: `here` sends the prompt, `session` starts one, `open` opens the target. */
function legacyAction(step: Record<string, unknown>): unknown {
  const prompt = typeof step.prompt === 'string' ? step.prompt : '';
  if (step.kind === 'open') return { kind: 'open_url', url: typeof step.target === 'string' ? step.target : prompt };
  if (step.kind === 'session') return { kind: 'start_session', prompt, title: typeof step.label === 'string' ? step.label : undefined };
  return { kind: 'send_prompt', prompt };
}

/** OpenSpec actions need an OpenSpec folder and a change (the action's own, or the one this session works on). */
function openSpecRefusal(action: NextAction, openspec?: () => { enabled: boolean; change: string | null }): string | null {
  if (!isOpenSpecAction(action.kind) || !openspec) return null;
  const context = openspec();
  if (!context.enabled) return `${action.kind} only works in a folder that uses OpenSpec`;
  const change = 'change' in action ? action.change : undefined;
  if (!change && !context.change) return `${action.kind} needs a "change" (this session is not working on one)`;
  return null;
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
    case 'stage': return `Start the ${effect.stage} stage${effect.change ? ` of ${effect.change}` : ''} in a new session${effect.notes ? `, scoped: ${effect.notes}` : ''}`;
    case 'open_session': return 'Open the session';
    case 'message_session': return `Message the session: ${effect.text}`;
    case 'stage_next': return `Start the stage the change panel recommends next${effect.change ? ` for ${effect.change}` : ''}`;
    case 'open_change': return `Open the change${effect.change ? ` ${effect.change}` : ''}`;
    case 'relink_services': return `Re-link the approved K8s env cluster settings${effect.change ? ` of ${effect.change}` : ''}`;
    case 'mark_deployed': return `Mark ${effect.repo} as deployed${effect.change ? ` for ${effect.change}` : ''}`;
    case 'open_url': return isHttpUrl(effect.url) ? effect.url : '';
    case 'capability': return describeCapabilityChange(effect);
  }
}
