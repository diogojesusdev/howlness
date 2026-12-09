import type { SessionSummary } from '@howlness/protocol';
import { fmtUsd } from '../format';
import { launchedState, waitingFor } from '../orchestration';
import type { RailRowInfo } from '../railGroups';
import { isJobStage, ordinal, stageClass, stageIcon } from './stageStyle';

/**
 * How the sessions of an OpenSpec change are listed, after MAI Workstation's
 * Sessions tab (`SessionsTab.js`, `pbiBoard.js`): needs-you first, then
 * running, failed and idle, newest first inside each; a stage session is
 * named by its iteration ("1st Iteration") until it gets a name; a job stage
 * is one line; the line under the name says what the session does now.
 */

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const time = (session: SessionSummary) => Date.parse(session.lastTurnEndedAt ?? session.updatedAt) || 0;
const RANK = { needs: 0, running: 1, error: 2, idle: 3 } as const;

/** The title the engine gives a stage session (`runner.start`): while it has it, the session has no name of its own. */
export const defaultTitle = (session: SessionSummary): string | null => {
  const tag = session.openspec;
  return tag?.stage ? `${tag.stage} · ${tag.change}` : null;
};

/**
 * "1st Iteration", "2nd Iteration"… for the sessions of a stage that still
 * have their default title, counted per change and stage from the oldest
 * (archived ones count too, so a number never moves). A named session, and
 * a session of no stage, is not in the map: it is shown by its own title.
 */
export function iterationLabels(sessions: SessionSummary[]): Map<string, string> {
  const stamp = (session: SessionSummary) => Date.parse(session.createdAt) || 0;
  const unnamed = sessions
    .filter((session) => session.kind !== 'orchestrator' && !session.parentId && session.openspec?.stage && session.title === defaultTitle(session))
    .sort((a, b) => stamp(a) - stamp(b) || a.id.localeCompare(b.id));
  const counts = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const session of unnamed) {
    const key = `${session.openspec!.change}|${session.openspec!.stage}`;
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    labels.set(session.id, `${ordinal(n)} Iteration`);
  }
  return labels;
}

/** Needs-you, running, failed, then the rest; newest first inside each. */
export function byAttention(sessions: SessionSummary[]): SessionSummary[] {
  return [...sessions].sort((a, b) => RANK[launchedState(a)] - RANK[launchedState(b)] || time(b) - time(a));
}

/** The line under a card's name: what the session does now, or how it ended (MAI's `subtitleOf`). */
export function cardLine(session: SessionSummary, all: SessionSummary[]): NonNullable<RailRowInfo['line']> {
  const state = launchedState(session);
  const driving = session.kind === 'orchestrator' && state !== 'needs' ? waitingFor(session, all) : [];
  if (driving.length > 0) return { text: `Orchestrating… ${driving.map((item) => item.openspec?.stage ?? item.title).join(', ')}`, tone: 'green' };
  switch (state) {
    case 'needs': return { text: 'Waiting for your answer', tone: 'amber' };
    case 'running': return { text: 'Working…', tone: 'green' };
    case 'error': return { text: session.state === 'interrupted' ? 'Stopped' : 'Failed · see the session', tone: 'red' };
    default:
      return session.lastResult
        ? { text: `“${clip(session.lastResult.replace(/\s+/g, ' '), 46)}”`, tone: '' }
        : { text: `Idle${session.branch ? ` · ${clip(session.branch, 36)}` : ''}`, tone: '' };
  }
}

/** The card of a session of a change: tag, name, status dot, cost and the line under the name. */
export function rowInfo(session: SessionSummary, context: { labels: Map<string, string>; all: SessionSummary[] }): RailRowInfo {
  const stage = session.openspec?.stage ?? null;
  const state = launchedState(session);
  const orchestrating = session.kind === 'orchestrator' && state === 'idle' && waitingFor(session, context.all).length > 0;
  return {
    title: context.labels.get(session.id) ?? (session.title || 'Untitled session'),
    tag: stage ? { text: stage, className: stageClass(stage), icon: stageIcon(stage) } : null,
    dot: state === 'error' ? 'failed' : state === 'idle' && !orchestrating ? '' : state === 'idle' ? 'running' : state,
    line: cardLine(session, context.all),
    cost: session.costUsd > 0 ? fmtUsd(session.costUsd) : null,
    compact: isJobStage(stage),
  };
}
