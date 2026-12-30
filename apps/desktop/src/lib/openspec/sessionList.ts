import type { SessionSummary } from '@howlness/protocol';
import { fmtUsd, totalUsd } from '../format';
import { blockingWaitText, launchedState, stateMark, waitingFor, waitingText } from '../orchestration';
import type { RailRowInfo } from '../railGroups';
import { isJobStage, stageChipClass, stageIconName } from './stageStyle';

/**
 * How the sessions of an OpenSpec change are listed, after the legacy tool's
 * Sessions tab (`SessionsTab.js`, `pbiBoard.js`), in the order they were
 * started. A stage tag identifies
 * the stage session; the status line says what the session does now.
 */

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Newest first, by when each was started: a row never moves under the pointer, its mark says what it does. */
export function byStart(sessions: SessionSummary[]): SessionSummary[] {
  return [...sessions].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
}

/**
 * A change's sessions as its group lists them: the ones that are no stage (a Change Master's own tasks, tagged `stage: null`
 * or untagged) first, directly under the Change Master card, then the stage sessions; each part newest first (ADR-0087).
 */
export function pinNormalFirst(sessions: SessionSummary[]): SessionSummary[] {
  const ordered = byStart(sessions);
  return [...ordered.filter((session) => !session.openspec?.stage), ...ordered.filter((session) => session.openspec?.stage)];
}

/** The line under a card's name: what the session does now, or how it ended (the legacy tool's `subtitleOf`). */
export function cardLine(session: SessionSummary, all: SessionSummary[]): NonNullable<RailRowInfo['line']> {
  const state = launchedState(session);
  // A turn held by a wait on another session says what it waits for: "Working…" / "Orchestrating…" would hide that it
  // cannot act for minutes while it holds the turn.
  const held = blockingWaitText(session);
  if (held) return { text: held, tone: '' };
  const driving = session.kind === 'workspace-master' && state !== 'needs' ? waitingFor(session, all) : [];
  if (driving.length > 0) return { text: `Orchestrating… ${driving.map((item) => item.openspec?.stage ?? item.title).join(', ')}`, tone: 'green' };
  switch (state) {
    case 'needs': return { text: waitingText(session), tone: 'amber' };
    case 'running': return { text: 'Working…', tone: 'green' };
    case 'error': return { text: session.state === 'interrupted' ? 'Stopped' : 'Failed · see the session', tone: 'red' };
    default:
      return session.lastResult
        ? { text: `“${clip(session.lastResult.replace(/\s+/g, ' '), 46)}”`, tone: '' }
        : { text: `Idle${session.branch ? ` · ${clip(session.branch, 36)}` : ''}`, tone: '' };
  }
}

/** The card of a session of a change: tag, name, status dot, cost and the line under the name. */
export function rowInfo(session: SessionSummary, context: { all: SessionSummary[] }): RailRowInfo {
  const stage = session.openspec?.stage ?? null;
  const state = launchedState(session);
  const orchestrating = session.kind === 'workspace-master' && state === 'idle' && waitingFor(session, context.all).length > 0;
  return {
    title: stage ? undefined : session.title || 'Untitled session',
    tag: stage ? { text: stage, className: stageChipClass(stage), icon: stageIconName(stage) } : null,
    dot: orchestrating ? 'running' : stateMark(session),
    line: cardLine(session, context.all),
    cost: totalUsd(session.costUsd, session.credits) > 0 ? fmtUsd(totalUsd(session.costUsd, session.credits)) : null,
    compact: isJobStage(stage),
  };
}
