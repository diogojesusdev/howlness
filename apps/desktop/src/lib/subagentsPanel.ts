import type { SessionSummary, SubagentInfo, TimelineItem } from '@howlness/protocol';
import { agentReads, firstWords, isCopilotAgent, laneView, type LaneView } from './agentLanes';
import { subagentRows, type SubagentRow } from './subagentGroup';

/**
 * The side panel's Sub-agents tab (ADR-0085): every sub-agent of the open session in one list. A sub-agent of howlness's
 * own `task` (Copilot's too: it is given that tool, not its built-in one) is a session of its own with a thread to read,
 * to write to and to stop. A sub-agent an older Copilot run started with its built-in tool has no session, only the call
 * and its report in the log: it is listed too, read-only.
 */
export interface AgentEntry {
  /** `agent:<session id>` for a sub-agent with a session, `legacy:<log item id>` for a built-in call kept in an old log. */
  key: string;
  name: string;
  live: boolean;
  /** Paused on a question or an approval. */
  needs: boolean;
  /** One word when it did not simply run or finish. */
  word: string;
  tone: 'ok' | 'warn' | 'err' | 'info' | '';
  /** What it does now, or the last thing it said. */
  line: string;
  startedAt: number;
  /** Null while it runs, and when nobody saw it end. */
  endedAt: number | null;
  /** What it was asked, in full. */
  task: string;
  /** Its report, in full; '' while there is none. */
  report: string;
  /** The sub-agent with a session behind it; null for a legacy call. */
  row: SubagentRow | null;
}

export const agentKey = (childId: string): string => `agent:${childId}`;
export const legacyKey = (itemId: string): string => `legacy:${itemId}`;
/** The entry a lane in the log stands for: where a click on it goes. */
export const laneKey = (lane: Pick<LaneView, 'id' | 'row'>): string => (lane.row ? agentKey(lane.row.info.childId) : legacyKey(lane.id));

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const time = (iso: string | null | undefined): number | null => {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(at) ? at : null;
};

/**
 * The tab's list: what runs now first, oldest first, so a row does not move while the reader looks at it; what ended
 * follows, newest first. `activity`: the last step seen of each sub-agent, by its session id. `turnLive`: the open
 * session's turn still runs (a legacy call without an answer in a finished turn never got one).
 */
export function agentEntries({ infos, sessions, timeline, activity = {}, turnLive }: {
  infos: readonly SubagentInfo[];
  sessions: readonly SessionSummary[];
  timeline: readonly TimelineItem[];
  activity?: Readonly<Record<string, string>>;
  turnLive: boolean;
}): AgentEntry[] {
  const children = subagentRows(infos, sessions).map((row): AgentEntry => {
    const needs = row.live && row.mark === 'needs';
    return {
      key: agentKey(row.info.childId),
      name: row.name,
      live: row.live,
      needs,
      word: needs ? 'needs you' : row.badge.text,
      tone: needs ? 'warn' : row.badge.tone,
      line: row.live ? oneLine(activity[row.info.childId] || row.info.task) : firstWords(row.info.text ?? '') || oneLine(row.info.task),
      startedAt: time(row.info.startedAt) ?? 0,
      endedAt: row.live ? null : time(row.info.endedAt),
      task: row.info.task,
      report: (row.info.text ?? '').replace(/^\[(?:partial|blocked): ([^\]]*)\]\n?/, ''),
      row,
    };
  });
  const legacyItems = timeline.filter(isCopilotAgent);
  const reads = legacyItems.length ? agentReads(timeline) : new Map();
  const legacy = legacyItems.map((item): AgentEntry => {
    const lane = laneView(item, { infos: [], sessions, reads, turnLive });
    return {
      key: legacyKey(item.id),
      name: lane.name,
      live: lane.live,
      needs: false,
      word: lane.word,
      tone: lane.tone,
      line: lane.live ? 'Working' : firstWords(lane.report) || oneLine(lane.task),
      startedAt: lane.startedAt,
      endedAt: lane.endedAt,
      task: lane.task,
      report: lane.report,
      row: null,
    };
  });
  return [...children, ...legacy].sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    return a.live ? a.startedAt - b.startedAt : (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt);
  });
}
