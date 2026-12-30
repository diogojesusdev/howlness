import type { SessionSummary } from '@howlness/protocol';
import { changeOfIn } from './changeOf';
import type { SessionIndex } from '../sessionIndex';

/**
 * Which changes of a folder have a session that waits for the user (a
 * question or an approval), from the live session list: the change's
 * Workspace Master included, archived sessions not. The rule is `liveState`'s
 * (openspec.svelte.ts), kept here without the store so it is unit-tested.
 */
export function needsYou(session: SessionSummary): boolean {
  if (session.archivedAt) return false;
  return session.state === 'needs' || (!!session.hasQuestions && session.state === 'running');
}

/** The question is on screen already: its session, or the session whose chat shows a sub-agent's question, is the open one. */
export const askedHere = (session: SessionSummary, openId: string | null): boolean => !!openId && (session.id === openId || session.parentId === openId);

/** `openId`: the session on screen, whose own question is not counted again. */
export function needsByChange(sessions: SessionSummary[], scopeId: string, index?: SessionIndex, openId: string | null = null): Map<string, number> {
  const out = new Map<string, number>();
  const byId = index?.byId ?? new Map(sessions.map((session) => [session.id, session]));
  for (const session of sessions) {
    if ((index ? index.changeHome(session) ?? session.scopeId : session.scopeId) !== scopeId || !needsYou(session) || askedHere(session, openId)) continue;
    // A sub-agent waiting for the user is its change's question too.
    const change = index ? index.change(session) : changeOfIn(session, byId);
    if (!change) continue;
    out.set(change, (out.get(change) ?? 0) + 1);
  }
  return out;
}
