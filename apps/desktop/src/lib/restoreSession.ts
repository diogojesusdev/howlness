import type { SessionSummary } from '@howlness/protocol';

/**
 * The session a workspace opens by itself: only the one the user last had open there (the id the workspace
 * remembered when they picked it), and only while it is still on offer.
 *
 * It must never fall back to the newest session. That fallback opened a session the user never chose whenever the
 * remembered one had gone (archived by the OpenSpec panel, deleted, or never in the list) — and after an
 * orchestrator started work, the newest session was exactly the one it had just launched, so coming back to the
 * window looked like being moved into that new session.
 */
export function sessionToRestore(sessions: readonly SessionSummary[], remembered: string | null): SessionSummary | null {
  if (!remembered) return null;
  return sessions.find((session) => session.id === remembered) ?? null;
}
