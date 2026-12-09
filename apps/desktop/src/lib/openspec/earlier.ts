import type { SessionSummary } from '@howlness/protocol';
import { launchedSessions, launchedState } from '../orchestration';

/**
 * Which sessions of a change are "earlier" and put away (archived) by the
 * OpenSpec panel, as MAI Workstation's Sessions tab does (`splitSessions` in
 * pbiBoard.js): finished work that is no longer part of the conversation.
 *
 * A session stays when it works, waits for the user or failed, is the open
 * one, never ran a turn (until it is a day old), or (with the change's orchestrator) was started or
 * messaged since the user's last request to it. Without an orchestrator there
 * is no last request, so a session stays until it is a day old or a newer
 * session ran the same stage. Sessions of no change, orchestrators, temporary
 * ones and sub-agents are never picked.
 */

export const EARLIER_AFTER_MS = 24 * 60 * 60 * 1000;

const time = (session: SessionSummary) => Date.parse(session.lastTurnEndedAt ?? session.updatedAt) || 0;

export function earlierSessions(
  sessions: SessionSummary[],
  options: { scopeId: string; selectedId?: string | null; now?: number },
): SessionSummary[] {
  const now = options.now ?? Date.now();
  const inScope = sessions.filter((session) => session.scopeId === options.scopeId && !session.archivedAt);
  const orchestrators = new Map<string, SessionSummary>();
  for (const session of inScope) {
    if (session.kind === 'orchestrator' && session.openspec && !session.openspec.stage) orchestrators.set(session.openspec.change, session);
  }
  const candidates = inScope.filter((session) => session.openspec?.change && session.kind !== 'orchestrator' && session.kind !== 'temporary' && !session.parentId);

  const newest = new Map<string, number>();
  const stageKey = (session: SessionSummary) => `${session.openspec!.change}|${session.openspec!.stage ?? ''}`;
  for (const session of candidates) {
    if (session.openspec!.stage) newest.set(stageKey(session), Math.max(newest.get(stageKey(session)) ?? 0, time(session)));
  }

  const kept = new Set<string>();
  for (const orchestrator of orchestrators.values()) {
    for (const session of launchedSessions(orchestrator, inScope)) kept.add(session.id);
  }

  return candidates
    .filter((session) => {
      // A session that never finished a turn is a fresh one, unless it has sat for a day: then it is as earlier as any other.
      const ranOrStale = !!session.lastTurnEndedAt || now - (Date.parse(session.createdAt) || now) > EARLIER_AFTER_MS;
      if (launchedState(session) !== 'idle' || session.id === options.selectedId || !ranOrStale || kept.has(session.id)) return false;
      if (orchestrators.has(session.openspec!.change)) return true;
      return now - time(session) > EARLIER_AFTER_MS || (!!session.openspec!.stage && time(session) < newest.get(stageKey(session))!);
    })
    .sort((a, b) => time(b) - time(a));
}
