import type { SessionSummary } from '@howlness/protocol';

interface SessionPicks {
  model: string | null;
  thinking: string;
  contextLimit: number | null;
  contextTier: SessionSummary['contextTier'] | null;
}

/**
 * The selectors for a session follow what the engine reports. This matters for Copilot's `auto` mode:
 * the CLI resolves the model (and with it the effort) itself, and the session summary then carries the
 * values actually in use, which the pickers must show instead of the ones last chosen.
 */
export function picksFromSession<T extends SessionPicks>(picks: T, session: SessionSummary): T {
  return {
    ...picks,
    model: session.model ?? picks.model,
    thinking: session.thinking ?? picks.thinking,
    contextLimit: session.contextLimit ?? null,
    contextTier: session.contextTier ?? null,
  };
}
