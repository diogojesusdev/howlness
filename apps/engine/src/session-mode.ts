import type { SessionMode } from '@howlness/protocol';

export const SESSION_MODES: readonly SessionMode[] = ['autopilot', 'normal'];
export const DEFAULT_SESSION_MODE: SessionMode = 'normal';

export function parseSessionMode(value: unknown): SessionMode | null {
  // Sessions saved before the merge stored 'grill' (and 'grilla' before its rename); they keep the same
  // instructions, now called normal.
  if (value === 'grill' || value === 'grilla') return 'normal';
  return typeof value === 'string' && (SESSION_MODES as readonly string[]).includes(value) ? (value as SessionMode) : null;
}

const AUTOPILOT = 'Session mode: AUTOPILOT. The user wants this goal finished without being interrupted. Keep going until the goal is '
  + 'achieved and verified. Do not stop to ask for confirmation, preferences or approval of your plan: pick the most reasonable option, '
  + 'state the assumption in one line, and continue. Call ask_user only when you truly cannot proceed without the user: a missing secret '
  + 'or access you cannot obtain, a choice that is destructive or irreversible, or an ambiguity where a wrong guess would waste '
  + 'substantial work. When you do ask, ask once, with everything you need. Do not end a turn with a status update while work remains; '
  + 'end it when the goal is done (or genuinely blocked), with a short summary of what you did and what you assumed.';

// Headless sessions have no ask_user tool: the same instruction, asked in the reply instead.
const AUTOPILOT_NO_ASK = AUTOPILOT.replace(
  'Call ask_user only when you truly cannot proceed without the user: a missing secret or access you cannot obtain, a choice that is destructive or irreversible, or an ambiguity where a wrong guess would waste substantial work. When you do ask, ask once, with everything you need.',
  'Ask the user in your reply only when you truly cannot proceed without them: a missing secret or access you cannot obtain, a choice that is destructive or irreversible, or an ambiguity where a wrong guess would waste substantial work. Ask once, with everything you need.',
);

const NORMAL = 'Session mode: NORMAL. Be adversarial and careful. Before acting, think hard about each decision: what could be wrong, what '
  + 'the user may not have considered, which alternatives exist and why you reject them. Challenge the request itself when you see a flaw, '
  + 'a hidden cost or a simpler approach, and say so plainly. Never guess: whenever anything is unclear, ambiguous, missing or not fully '
  + 'understood by you, call ask_user before going further, one focused question at a time, with your recommended answer and why. Ask '
  + 'again whenever a new unclear point appears; do not batch assumptions silently. Only start a step once you can explain exactly what '
  + 'you are doing and why.';

const NORMAL_RESET = 'Session mode: NORMAL. Earlier mode instructions no longer apply: work as usual, asking the user only for decisions '
  + 'that are genuinely theirs.';

/** What decides whether a session may stop to ask the user: it runs unattended when nobody is there to answer. */
export interface ModeSubject {
  kind?: string;
  parentId?: string | null;
  hookRun?: unknown;
  openspec?: { stage?: string | null } | null;
}

/**
 * A session that runs without the user at the keyboard: a lead (Workspace Master), a hook's session, a review, a runbook
 * generator (all `kind` other than `work`), a sub-agent, and an OpenSpec stage run. They never get normal mode's
 * "ask first" block, so they keep running as they did.
 */
export function unattendedSession(session: ModeSubject): boolean {
  return (session.kind ?? 'work') !== 'work' || !!session.parentId || !!session.hookRun || !!session.openspec?.stage;
}

/**
 * The text added to a turn so the agent follows the session's mode. `asks` is false when the session cannot or must not
 * stop to ask (unattended, or its agent has no ask_user tool): normal then adds nothing, as before.
 */
export function modeGuidance(mode: SessionMode, announced: SessionMode | undefined, asks = true): string {
  if (mode === 'autopilot') return asks ? AUTOPILOT : AUTOPILOT_NO_ASK;
  if (asks) return announced && announced !== 'normal' ? `Earlier mode instructions no longer apply. ${NORMAL}` : NORMAL;
  // Back to normal after another mode: the model still has that mode's text in its context.
  return announced && announced !== 'normal' ? NORMAL_RESET : '';
}
