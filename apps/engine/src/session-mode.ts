import type { SessionMode } from '@howlness/protocol';

export const SESSION_MODES: readonly SessionMode[] = ['autopilot', 'normal', 'grill'];
export const DEFAULT_SESSION_MODE: SessionMode = 'normal';

export function parseSessionMode(value: unknown): SessionMode | null {
  // Sessions saved before the rename stored 'grilla'; keep them in the same mode.
  if (value === 'grilla') return 'grill';
  return typeof value === 'string' && (SESSION_MODES as readonly string[]).includes(value) ? (value as SessionMode) : null;
}

const AUTOPILOT = 'Session mode: AUTOPILOT. The user wants this goal finished without being interrupted. Keep going until the goal is '
  + 'achieved and verified. Do not stop to ask for confirmation, preferences or approval of your plan: pick the most reasonable option, '
  + 'state the assumption in one line, and continue. Call ask_user only when you truly cannot proceed without the user: a missing secret '
  + 'or access you cannot obtain, a choice that is destructive or irreversible, or an ambiguity where a wrong guess would waste '
  + 'substantial work. When you do ask, ask once, with everything you need. Do not end a turn with a status update while work remains; '
  + 'end it when the goal is done (or genuinely blocked), with a short summary of what you did and what you assumed.';

const GRILL = 'Session mode: GRILL. Be adversarial and careful. Before acting, think hard about each decision: what could be wrong, what '
  + 'the user may not have considered, which alternatives exist and why you reject them. Challenge the request itself when you see a flaw, '
  + 'a hidden cost or a simpler approach, and say so plainly. Never guess: whenever anything is unclear, ambiguous, missing or not fully '
  + 'understood by you, call ask_user before going further, one focused question at a time, with your recommended answer and why. Ask '
  + 'again whenever a new unclear point appears; do not batch assumptions silently. Only start a step once you can explain exactly what '
  + 'you are doing and why.';

const NORMAL_RESET = 'Session mode: NORMAL. Earlier mode instructions no longer apply: work as usual, asking the user only for decisions '
  + 'that are genuinely theirs.';

const NORMAL = 'Session mode: NORMAL. Ask before acting only when a choice is costly to undo or changes the outcome, the code, docs and '
  + 'repo instructions cannot settle it, and no default is obviously right: a design or behaviour choice, scope that reads two ways, '
  + 'which of several targets, a destructive or externally visible step. Then call ask_user once: batch related questions, give '
  + 'concrete options, put your recommended one first. Never ask what you can look up or decide yourself: names, formatting, the '
  + 'repo\'s own style, or the user\'s own words repeated back. When you go on with a small assumption, state it in one line.';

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
  if (mode === 'autopilot') return AUTOPILOT;
  if (mode === 'grill') return GRILL;
  if (asks) return announced && announced !== 'normal' ? `Earlier mode instructions no longer apply. ${NORMAL}` : NORMAL;
  // Back to normal after another mode: the model still has that mode's text in its context.
  return announced && announced !== 'normal' ? NORMAL_RESET : '';
}
