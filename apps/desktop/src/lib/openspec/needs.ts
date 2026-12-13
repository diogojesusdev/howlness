import type { SessionSummary } from '@howlness/protocol';
import { changeOf } from './changeOf';

/**
 * Which changes of a folder have a session that waits for the user (a
 * question or an approval), from the live session list: the change's
 * orchestrator included, archived sessions not. The rule is `liveState`'s
 * (openspec.svelte.ts), kept here without the store so it is unit-tested.
 */
export function needsYou(session: SessionSummary): boolean {
  if (session.archivedAt) return false;
  return session.state === 'needs' || (!!session.hasQuestions && session.state === 'running');
}

export function needsByChange(sessions: SessionSummary[], scopeId: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const session of sessions) {
    if (session.scopeId !== scopeId || !needsYou(session)) continue;
    // A sub-agent waiting for the user is its change's question too.
    const change = changeOf(session, sessions);
    if (!change) continue;
    out.set(change, (out.get(change) ?? 0) + 1);
  }
  return out;
}
