/**
 * Smart compact (ADR-0096): between two turns the engine starts a fresh model context when that costs less than going on
 * with the old one. No model writes a summary: the new context starts from a recap of the chat (see `rolloverRecap`), and
 * the user's thread stays whole.
 *
 * What counts is how much a session has GROWN, not how big it is: the instructions and tool definitions alone can be
 * 50k tokens, and a fresh context pays for those again. A limit below that size would reset a session that has nothing
 * to shed.
 */

/** Growth worth shedding when the prompt cache is cold: the next prompt pays the full price of every token anyway. */
export const COLD_GROWTH_TOKENS = 30_000;
/**
 * Growth worth shedding while the cache is warm. A fresh context has to be written to the cache again, at about 25 times
 * the price of reading, so a smaller saving would not be earned back before the next reset.
 */
export const WARM_GROWTH_TOKENS = 120_000;
/** Close to the window the backend is about to pay a model to summarise: a reset first is cheaper and keeps exact words. */
export const NEAR_LIMIT = 0.75;
const NEAR_LIMIT_GROWTH_TOKENS = 40_000;
/** The size of a fresh context when it was never measured (a session from before it was recorded). */
export const DEFAULT_BASE_TOKENS = 50_000;

const MINUTE = 60_000;
/** How long most providers keep a prompt cached after its last use. */
export const DEFAULT_CACHE_MS = 5 * MINUTE;
/** DeepSeek keeps its cache on disk for hours: measured 87% hits after 10 to 60 minutes. */
export const DEEPSEEK_CACHE_MS = 120 * MINUTE;

export const cacheLifetime = (model: string | null | undefined): number => (/deepseek/i.test(model ?? '') ? DEEPSEEK_CACHE_MS : DEFAULT_CACHE_MS);

export interface RolloverFacts {
  smartCompact?: boolean;
  /** A sub-agent, a hidden hook run or a side chat: short-lived or read-only, never rolled over. */
  excluded: boolean;
  contextTokens: number;
  /** What a fresh context of this session holds before any work: its first call. Null when it was never measured. */
  baseTokens: number | null;
  contextWindow: number | null;
  /** When the last turn ended; null when no turn has finished yet. */
  lastTurnEndedAt: string | null;
  /** When the backend says the prompt cache expires (ms); null when it does not say. */
  cacheExpiresAt: number | null;
  /** How long this model's cache lasts, for a backend that does not say. */
  cacheMs: number;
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
  const base = facts.baseTokens ?? DEFAULT_BASE_TOKENS;
  const growth = facts.contextTokens - base;
  const cold = facts.now >= (facts.cacheExpiresAt ?? ended + facts.cacheMs);
  if (cold && growth >= COLD_GROWTH_TOKENS) return 'cold';
  if (growth >= WARM_GROWTH_TOKENS) return 'warm';
  const nearLimit = facts.contextWindow != null && facts.contextWindow > base && facts.contextTokens >= facts.contextWindow * NEAR_LIMIT;
  return nearLimit && growth >= NEAR_LIMIT_GROWTH_TOKENS ? 'warm' : null;
}
