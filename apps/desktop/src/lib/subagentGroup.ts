import type { SessionSummary, SubagentInfo } from '@howlness/protocol';
import { stateMark, type SessionMark } from './orchestration';
import { subagentBadge, type SubagentBadge } from './subagentBadge';

/**
 * The header's sub-agent group: one quiet row per sub-agent the open session spawned with `task`, so the reader can see
 * the delegated work from the header (not only from the card in the thread) and jump to it. The rows come from the
 * session's own meta (`SubagentInfo`, which survives a reload and a restart) plus the child's session summary for its
 * emoji, its title and its live state; a sub-agent whose own session the app no longer has is still listed as
 * interrupted rather than dropped.
 */
export interface SubagentRow {
  info: SubagentInfo;
  /** The sub-agent's own session, when the app still has it. */
  child: SessionSummary | null;
  /** The state word and tone the thread's card uses (running, done, partial, blocked, failed, ended, interrupted). */
  badge: SubagentBadge;
  /** The one-line state under the name: the badge's own sentence, plus what it was asked to do when it still runs. */
  line: string;
  /** Working now, or waiting for the user: the row the reader has to be able to reach at once. */
  live: boolean;
  /** The rail's mark for that session, so the group and the rest of the app agree. */
  mark: SessionMark;
  /** The name to draw: the sub-agent's own, else its session's title. */
  name: string;
  emoji: string | null;
}

/** The one line a row shows under the name: what it is doing, or how it ended. */
export function subagentLine(badge: SubagentBadge, info: Pick<SubagentInfo, 'task'>, live: boolean): string {
  if (live) {
    const task = info.task.replace(/\s+/g, ' ').trim();
    return task ? `${badge.text} · ${task.length > 60 ? `${task.slice(0, 59)}…` : task}` : badge.text;
  }
  return badge.text;
}

/**
 * The rows of the open session's sub-agents: the live ones first (working, then waiting for the user), then the ones
 * that ended, newest first. Nothing when the session never spawned one, so a session's header stays quiet.
 */
export function subagentRows(infos: readonly SubagentInfo[], sessions: readonly SessionSummary[]): SubagentRow[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const rows: SubagentRow[] = [];
  for (const info of infos) {
    const child = byId.get(info.childId) ?? null;
    const mark: SessionMark = child ? stateMark(child) : info.state === 'running' ? 'running' : 'failed';
    // A `running` entry whose child is not running any more never reported an end: the app stopped while it ran, or
    // its session is gone. Either way nothing is working on it, and it reads interrupted rather than claiming the work.
    const orphaned = info.state === 'running' && !(child && (child.state === 'running' || child.state === 'needs'));
    // A follow-up turn (a message written to it) wakes an ended sub-agent: its session works again, its record still says it ended.
    const resumed = info.state !== 'running' && child?.state === 'running';
    const state: SubagentInfo['state'] = orphaned ? 'interrupted' : resumed ? 'running' : info.state;
    const badge = subagentBadge({
      state,
      outcome: resumed ? null : info.outcome ?? null,
      reason: info.reason ?? (state === 'interrupted' ? 'the app stopped while it ran' : undefined),
    });
    const live = state === 'running' || mark === 'needs';
    rows.push({
      info,
      child,
      badge,
      line: subagentLine(badge, info, live),
      live,
      mark,
      name: info.name?.trim() || child?.title || 'sub-agent',
      emoji: child?.emoji ?? null,
    });
  }
  const endedAt = (row: SubagentRow) => Date.parse(row.info.endedAt ?? row.child?.lastTurnEndedAt ?? row.child?.updatedAt ?? row.info.startedAt) || 0;
  const startedAt = (row: SubagentRow) => Date.parse(row.info.startedAt) || 0;
  return rows.sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    if (a.live) return startedAt(a) - startedAt(b);
    return endedAt(b) - endedAt(a);
  });
}

/** How many of the session's sub-agents are working or waiting for the user right now. */
export const liveSubagents = (rows: readonly SubagentRow[]): SubagentRow[] => rows.filter((row) => row.live);

/** What the header's group is called: one name for the toggle, its title and its rows' group. */
export const SUBAGENT_GROUP_LABEL = 'Sub-agents from this session';

/** The tone class the header's rows share with the rail: ok/running is green, a warning amber, a failure red. */
export function subagentToneClass(tone: SubagentBadge['tone']): '' | 'amber' | 'green' | 'red' {
  if (tone === 'warn') return 'amber';
  if (tone === 'err') return 'red';
  if (tone === 'ok' || tone === 'info') return 'green';
  return '';
}
