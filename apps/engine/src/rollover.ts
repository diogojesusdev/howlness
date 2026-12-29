/**
 * Smart compact (ADR-0088): between two turns the engine starts a fresh model context when the old one is large and
 * its prompt cache has gone cold, so the next prompt does not pay to re-read it. No model writes a summary: the new
 * context starts from a plain recap of the chat (see `rolloverRecap`), and the user's thread stays whole.
 */

/** A Workspace Master or Change Master: long-lived, so it rolls over earlier and also when the cache is warm. */
export const LEAD_COLD_TOKENS = 40_000;
export const LEAD_COLD_IDLE_MS = 5 * 60_000;
export const LEAD_WARM_TOKENS = 80_000;
/** Every other session: only when the cache is cold, and only when the context is big. */
export const NORMAL_COLD_TOKENS = 100_000;
export const NORMAL_COLD_IDLE_MS = 10 * 60_000;

export interface RolloverFacts {
  smartCompact?: boolean;
  /** A Workspace Master or Change Master. */
  lead: boolean;
  /** A sub-agent, a hidden hook run or a side chat: short-lived or read-only, never rolled over. */
  excluded: boolean;
  contextTokens: number;
  /** When the last turn ended; null when no turn has finished yet. */
  lastTurnEndedAt: string | null;
  /** Whether the thread holds an assistant reply, i.e. there is a model history to leave behind. */
  hasReply: boolean;
  /** The prompt about to be sent is howlness's own (a retry, the silent plan reminder, an internal message). */
  internal: boolean;
  now: number;
}

/** Why a prompt should start on a fresh context, or null when it should not. Pure, so the thresholds are testable. */
export function rolloverReason(facts: RolloverFacts): 'cold' | 'warm' | null {
  if (facts.smartCompact === false || facts.excluded || facts.internal || !facts.hasReply) return null;
  const ended = facts.lastTurnEndedAt ? Date.parse(facts.lastTurnEndedAt) : NaN;
  if (!Number.isFinite(ended)) return null;
  const idle = facts.now - ended;
  if (facts.lead) {
    if (facts.contextTokens >= LEAD_WARM_TOKENS) return 'warm';
    return facts.contextTokens >= LEAD_COLD_TOKENS && idle >= LEAD_COLD_IDLE_MS ? 'cold' : null;
  }
  return facts.contextTokens >= NORMAL_COLD_TOKENS && idle >= NORMAL_COLD_IDLE_MS ? 'cold' : null;
}
