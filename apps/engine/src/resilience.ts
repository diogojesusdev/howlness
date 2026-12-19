import type { Settings, SessionState } from '@howlness/protocol';

/**
 * Failure handling that does not depend on a session being open: which provider errors are worth retrying and how
 * long to wait, the default timeout of shell commands, and who may recover a failed session (retry_session /
 * resume_session). Pure, so the rules are tested without an engine.
 */

export interface ResilienceLimits {
  /** Extra attempts after a transient provider error before the session ends in `error`. 0 turns it off. */
  transientRetries: number;
  /** Timeout of a shell command that gives none, in seconds. 0 means no default. */
  commandTimeoutSeconds: number;
  /** The longest timeout a command may ask for, in seconds. */
  commandMaxTimeoutSeconds: number;
  /** Recoveries a lead may make for one session before it must ask the user. */
  leadRecoveries: number;
}

export const DEFAULT_RESILIENCE: ResilienceLimits = {
  transientRetries: 3,
  commandTimeoutSeconds: 600,
  commandMaxTimeoutSeconds: 3600,
  leadRecoveries: 3,
};

const count = (value: unknown, fallback: number, min: number, max: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;

/** The stored settings with every missing or silly value replaced by its default. */
export function resilienceLimits(settings: Pick<Settings, 'resilience'> | null | undefined): ResilienceLimits {
  const stored = settings?.resilience ?? {};
  const maxTimeout = count(stored.commandMaxTimeoutSeconds, DEFAULT_RESILIENCE.commandMaxTimeoutSeconds, 10, 86_400);
  return {
    transientRetries: count(stored.transientRetries, DEFAULT_RESILIENCE.transientRetries, 0, 10),
    commandTimeoutSeconds: Math.min(maxTimeout, count(stored.commandTimeoutSeconds, DEFAULT_RESILIENCE.commandTimeoutSeconds, 0, 86_400)),
    commandMaxTimeoutSeconds: maxTimeout,
    leadRecoveries: count(stored.leadRecoveries, DEFAULT_RESILIENCE.leadRecoveries, 0, 10),
  };
}

// What retrying cannot fix: the key, the money, the size of the request, a refusal, a stop.
const PERMANENT = /\b(?:400|401|402|403|404|413|422)\b|authentication|unauthori[sz]ed|forbidden|invalid[ _-]?(?:api[ _-]?)?key|api key|no auth|insufficient|credits?\b|payment|billing|quota|context[ _-]?(?:length|window)|maximum context|too many tokens|prompt is too long|content[ _-]?(?:policy|filter)|moderation|safety|not found|aborted|cancel+ed|stopped by the user|user stopped/i;
// What passes: a dropped connection, a timeout, a busy or broken provider.
const TRANSIENT = /\b(?:408|425|429|500|502|503|504|520|521|522|523|524|529)\b|ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|socket hang up|fetch failed|network|connection (?:was )?(?:reset|closed|error|lost|terminated|refused)|other side closed|stream (?:ended|closed|terminated)|terminated|timed? ?out|timeout|overloaded|rate[ _-]?limit|too many requests|internal server error|bad gateway|service unavailable|gateway time-?out|temporar|try again|upstream|capacity/i;

/** Whether a provider error looks like one a retry can cure. Authentication, context length and refusals never are. */
export function isTransientError(message: string | null | undefined): boolean {
  const text = (message ?? '').trim();
  if (!text) return false;
  if (PERMANENT.test(text)) return false;
  return TRANSIENT.test(text);
}

/** How long to wait before attempt `attempt` (1 for the first retry): doubling, capped, with jitter so sessions do not retry in step. */
export function backoffMs(attempt: number, options: { baseMs?: number; maxMs?: number; random?: () => number } = {}): number {
  const base = options.baseMs ?? (Number(process.env.HOWLNESS_RETRY_BASE_MS) || 2000);
  const max = options.maxMs ?? 60_000;
  const random = options.random ?? Math.random;
  const raw = Math.min(max, base * 2 ** Math.max(0, attempt - 1));
  return Math.round(raw * (0.5 + 0.5 * random()));
}

export const SHELL_TOOLS = new Set(['bash', 'powershell']);

/**
 * The timeout to run a shell command with, in seconds, or null to leave the call alone. A call that gives none gets the
 * default; one that asks for more than the maximum is capped there. Longer runs are an explicit per-call opt-in.
 */
export function shellTimeout(toolName: string, input: Record<string, unknown>, limits: ResilienceLimits): number | null {
  if (!SHELL_TOOLS.has(toolName)) return null;
  const asked = typeof input.timeout === 'number' && Number.isFinite(input.timeout) && input.timeout > 0 ? input.timeout : null;
  if (asked === null) return limits.commandTimeoutSeconds > 0 ? limits.commandTimeoutSeconds : null;
  return Math.min(asked, limits.commandMaxTimeoutSeconds);
}

/** The note a retried turn starts with after a transient provider error. */
export function transientNote(reason: string): string {
  return `The previous request failed with a temporary provider error (${reason.replace(/\s+/g, ' ').slice(0, 200)}). `
    + 'Continue the same task from where it stopped, check what is already done, and do not repeat completed steps.';
}

export interface RecoveryTarget {
  id: string;
  state: SessionState;
  launchedBy?: string | null;
  watchedBy?: string[] | null;
  recoveries?: number | null;
  archivedAt?: string | null;
  running?: boolean;
}

export type RecoveryAction = 'retry' | 'resume';

/**
 * Why a lead may not retry (an `error` session) or resume (an `interrupted` one) a session, or null. Only a Workspace Master
 * or Change Master may, only for sessions it launched or watches, and only `cap` times before the user has to decide.
 */
export function recoveryRefusal(
  by: { id: string; lead: boolean },
  target: RecoveryTarget | null,
  action: RecoveryAction,
  cap: number,
): string | null {
  if (!by.lead) return 'only the Workspace Master and the Change Masters can recover other sessions.';
  if (!target) return 'there is no session with this id.';
  if (target.id === by.id) return 'a session cannot recover itself.';
  if (target.archivedAt) return 'that session is archived.';
  if (target.launchedBy !== by.id && !(target.watchedBy ?? []).includes(by.id)) {
    return 'you did not start that session and do not watch it. Watch it with watch_session first if it belongs to your work.';
  }
  if (target.running) return 'that session is still working.';
  if (action === 'retry' && target.state !== 'error') {
    return target.state === 'interrupted' ? 'that session was interrupted, not failed: use resume_session.' : `that session is ${target.state}, not failed.`;
  }
  if (action === 'resume' && target.state !== 'interrupted') {
    return target.state === 'error' ? 'that session failed: use retry_session.' : `that session is ${target.state}, not interrupted.`;
  }
  const used = target.recoveries ?? 0;
  if (used >= cap) {
    return `it was already recovered ${used} time${used === 1 ? '' : 's'} (the limit is ${cap}). Do not try again: tell the user what failed and what you suggest, `
      + 'and let them retry it in that session.';
  }
  return null;
}

/** What a lead is told about the ways to recover a failed or interrupted session. */
export function recoveryOptions(state: 'error' | 'interrupted', used: number, cap: number): string {
  const tool = state === 'error' ? 'retry_session' : 'resume_session';
  if (used >= cap) {
    return `This session was already recovered ${used} of ${cap} times, so do not recover it again: tell the user what failed and let them decide.`;
  }
  return `Options: read it first (read_session) to see why it stopped; then \`${tool}\` (session_id) continues it from where it stopped `
    + `(recovery ${used + 1} of ${cap}), or tell the user. Do not retry blindly: if the cause is not transient, a retry fails the same way.`;
}
