import type { Approval, Question, SessionSummary, SubagentInfo, TimelineItem } from '@howlness/protocol';
import { markdownPlain } from './markdownText';
import { subagentRows, type SubagentRow } from './subagentGroup';

/**
 * Sub-agents in the session log (ADR-0068): each one is a line of the chapter that started it, whichever backend runs
 * it. howlness's own `task` writes a `subagent` row with a session behind it. Copilot runs its sub-agents inside its own
 * session, so all the app has is the call and what it gave back.
 */
export type LaneItem = Extract<TimelineItem, { kind: 'subagent' }> | Extract<TimelineItem, { kind: 'tool' }>;

type ToolItem = Extract<TimelineItem, { kind: 'tool' }>;
const argsOf = (item: ToolItem): Record<string, unknown> => (item.args && typeof item.args === 'object' ? item.args as Record<string, unknown> : {});
const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** A sub-agent Copilot started itself: its call names the kind of agent and what to do. */
export function isCopilotAgent(item: TimelineItem): item is ToolItem {
  if (item.kind !== 'tool') return false;
  const args = argsOf(item);
  return !!str(args.agent_type) && !!str(args.prompt);
}
export const isLane = (item: TimelineItem): item is LaneItem => item.kind === 'subagent' || isCopilotAgent(item);

/** The `task` call behind a sub-agent row: the row says it all, so the call is not one more step. */
export function isDelegation(item: TimelineItem, lanes: readonly LaneItem[]): boolean {
  if (item.kind !== 'tool' || item.ok === false || !/(?:^|__|-)task$/.test(item.name)) return false;
  const task = str(argsOf(item).task);
  // A hook may add to the task it was given.
  return !!task && lanes.some((lane) => lane.kind === 'subagent' && lane.task.trim().startsWith(task));
}

/** What Copilot's `read_agent` calls said about each sub-agent it runs in the background, by its id; the newest wins. */
export function agentReads(items: readonly TimelineItem[]): Map<string, ToolItem> {
  const reads = new Map<string, ToolItem>();
  for (const item of items) {
    if (item.kind !== 'tool' || !/read_agent$/.test(item.name) && !/^Agent (?:completed|failed|is )/.test(item.resultText ?? '')) continue;
    const id = str(argsOf(item).agent_id);
    if (id && item.resultText) reads.set(id, item);
  }
  return reads;
}

export interface LaneView {
  id: string;
  name: string;
  /** What it was asked, in full. */
  task: string;
  live: boolean;
  /** It is paused on a question or an approval. */
  needs: boolean;
  /** One word when it did not simply finish: partial, blocked, failed, interrupted. */
  word: string;
  tone: 'warn' | 'err' | '';
  /** Its report, in full; '' while there is none. */
  report: string;
  startedAt: number;
  /** Null while it works, and when nobody saw it end. */
  endedAt: number | null;
  row: SubagentRow | null;
}

const time = (iso: string | null | undefined): number | null => {
  const at = Date.parse(iso ?? '');
  return Number.isFinite(at) ? at : null;
};

function copilotLane(item: ToolItem, reads: ReadonlyMap<string, ToolItem>, turnLive: boolean): LaneView {
  const args = argsOf(item);
  const startedAt = time(item.at) ?? 0;
  const text = item.resultText ?? '';
  const inBackground = /^Agent started in background with agent_id:\s*([\w-]+)/.exec(text)?.[1];
  const read = inBackground ? reads.get(inBackground) : undefined;
  const ended = !!read && /^Agent (?:completed|failed|is idle)/.test(read.resultText ?? '');
  const pending = inBackground ? !ended : item.ok === undefined && !text;
  const failed = item.ok === false || (ended && /^Agent failed/.test(read?.resultText ?? ''));
  return {
    id: item.id,
    name: str(args.description) || str(args.name) || 'Sub-agent',
    task: str(args.prompt),
    live: pending && turnLive,
    needs: false,
    word: failed ? 'failed' : pending && !turnLive && !inBackground ? 'interrupted' : '',
    tone: failed ? 'err' : pending && !turnLive && !inBackground ? 'warn' : '',
    // What it was told to do next is for the agent, not for the reader.
    report: inBackground ? (ended ? (read?.resultText ?? '').replace(/^Agent [^\n]*\n*/, '').trim() : '') : text,
    startedAt,
    endedAt: pending ? null : ended ? (time(read?.at) ?? startedAt) + (read?.durationMs ?? 0) : item.durationMs ? startedAt + item.durationMs : null,
    row: null,
  };
}

export function laneView(
  item: LaneItem,
  { infos, sessions, reads, turnLive }: {
    infos: readonly SubagentInfo[]; sessions: readonly SessionSummary[]; reads: ReadonlyMap<string, ToolItem>;
    /** Whether the turn it belongs to still runs: a Copilot call without an answer in a finished turn never got one. */
    turnLive: boolean;
  },
): LaneView {
  if (item.kind === 'tool') return copilotLane(item, reads, turnLive);
  const child = sessions.find((session) => session.id === item.childId);
  const known = infos.find((info) => info.childId === item.childId);
  // The row is rewritten when it ends, and then holds the end time: only the info and the session know when it started.
  const info: SubagentInfo = known ?? {
    childId: item.childId, parentId: '', name: item.name, task: item.task, state: item.state, outcome: item.outcome, reason: item.reason,
    startedAt: child?.createdAt ?? item.at, endedAt: item.state === 'running' ? null : child?.lastTurnEndedAt ?? item.at, tokens: 0, toolCalls: 0, text: item.text,
  };
  const row = subagentRows([info], sessions)[0]!;
  const quiet = row.badge.text === 'running' || row.badge.text === 'done' || row.badge.text === 'ended';
  return {
    id: item.id,
    name: item.name && item.name !== 'sub-agent' ? item.name : item.task.split('\n')[0]!.slice(0, 90),
    task: item.task,
    live: row.live,
    needs: row.live && row.mark === 'needs',
    word: quiet ? '' : row.badge.text,
    tone: quiet ? '' : row.badge.tone === 'err' ? 'err' : 'warn',
    // The state word already says "partial" or "blocked", so the prefix the agent reads is not repeated.
    report: (info.text ?? item.text ?? '').replace(/^\[(?:partial|blocked): ([^\]]*)\]\n?/, ''),
    startedAt: time(info.startedAt) ?? 0,
    endedAt: row.live ? null : time(info.endedAt),
    row,
  };
}

/**
 * What a sub-agent's own thread waits on: the approvals nobody decided and the one batch of questions nobody answered
 * (a batch is shown whole, in its order). The log and the side panel answer them with the same cards (ADR-0085).
 */
export function pendingAsks(items: readonly TimelineItem[] | null): { approvals: Approval[]; questions: Question[] } {
  const all = items ?? [];
  const approvals = all.flatMap((item) => (item.kind === 'approval' && !item.approval.decision ? [item.approval] : []));
  const waiting = all.flatMap((item) => (item.kind === 'question' && !item.question.answeredAt && !item.question.dismissedAt ? [item.question] : []));
  const batch = waiting[0]?.batchId;
  const questions = batch ? waiting.filter((question) => question.batchId === batch).sort((a, b) => (a.batchIndex ?? 1) - (b.batchIndex ?? 1)) : waiting.slice(0, 1);
  return { approvals, questions };
}

/** The first words of a report or a message, for one line of the log; opening it shows the rest. */
export function firstWords(text: string, max = 200): string {
  // A heading says what follows, not what was found.
  const body = text.replace(/^\s*#{1,6}\s[^\n]*\n+(?=\s*\S)/, '');
  const plain = markdownPlain(body.slice(0, max * 8)).replace(/\s+/g, ' ').trim();
  if (plain.length <= max) return plain;
  const sentence = plain.slice(0, max).match(/^.*[.!?](?=\s|$)/)?.[0];
  if (sentence && sentence.length > max / 3) return sentence;
  const cut = plain.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).trimEnd()}…`;
}

/** Where each lane's bar sits in the time they all took, in percent: which ones ran side by side. */
export function laneBars(lanes: readonly LaneView[], now: number): Array<{ left: number; width: number }> {
  const end = (lane: LaneView) => lane.endedAt ?? (lane.live ? now : lane.startedAt);
  const from = Math.min(...lanes.map((lane) => lane.startedAt));
  const span = Math.max(1, Math.max(...lanes.map(end)) - from);
  return lanes.map((lane) => {
    const width = Math.max(3, ((end(lane) - lane.startedAt) / span) * 100);
    return { left: Math.min(100 - width, ((lane.startedAt - from) / span) * 100), width };
  });
}
