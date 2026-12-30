/**
 * What howlness knows about cost (docs/COST-METRICS.md): the figures of a session, a workspace and the whole app, and what
 * howlness itself adds to every session. All money here is in dollars; Copilot credits are converted by the engine.
 */
import type { BackendId } from './index.js';

/** What a cost was paid for, in the order it is drawn. The first five are what the model read, the last two what it wrote. */
export const COST_PARTS = ['results', 'calls', 'definitions', 'system', 'messages', 'output', 'reasoning'] as const;
export type CostPart = typeof COST_PARTS[number];

/** What kind of tool a result in the context came from. */
export const TOOL_GROUPS = ['files', 'shell', 'search', 'web', 'browser', 'mcp', 'other'] as const;
export type ToolGroup = typeof TOOL_GROUPS[number];

/** Model calls howlness makes for itself, beside what the user asked for. */
export const OWN_WORK = ['auto-approval', 'hook', 'summary', 'tracker'] as const;
export type OwnWork = typeof OWN_WORK[number];

export type CostBucket = 'hour' | 'day' | 'month';
export type CostGroup = 'sessions' | 'workspaces' | 'kinds' | 'models' | 'contexts' | 'smart';

/** One bar's share of a row, so the page can follow a drag across the chart without asking again. */
export interface CostCell {
  bar: number;
  cost: number;
  /** Turns that began in this bar. */
  turns: number;
  calls: number;
  /** The context sizes of its calls added up: divide by `calls` for the average. */
  context: number;
  /** The length of the turns that were timed, and how many those are. */
  ms: number;
  timed: number;
  /** Turns that failed or were stopped. */
  failed: number;
  /** One figure per `COST_PARTS` entry, estimated. */
  parts: number[];
}

export interface CostRow {
  id: string;
  name: string;
  /** A session's main model and effort. */
  note?: string;
  /** The session still exists, so it can be opened. */
  open?: boolean;
  /** Replies the user marked as good or bad. */
  up?: number;
  down?: number;
  cells: CostCell[];
}

export interface CostBar {
  from: number;
  to: number;
  cost: number;
  /** The session that cost the most in it. */
  top: string | null;
}

export interface CostSummary {
  backend: BackendId;
  bucket: CostBucket;
  from: number;
  to: number;
  /** When recording began; null when nothing was recorded yet. */
  since: number | null;
  bars: CostBar[];
  /** The same length of time just before. `complete` is false when recording began later than its start. */
  before: { from: number; to: number; bars: number[]; complete: boolean };
  total: CostCell[];
  groups: Record<CostGroup, CostRow[]>;
  /** howlness's own calls, and turns that failed or were stopped; both are part of the total. */
  own: CostCell[];
  wasted: CostCell[];
}

export type CostHintKind = 'lower-context' | 'carry-over' | 'smart-compact';

/** One thing the user could do about cost now. The button does it. */
export interface CostHint {
  kind: CostHintKind;
  text: string;
  /** The context limit "Lower context limit" sets: tokens on PI, the default tier on Copilot. */
  limit?: number | 'default';
}

export interface SessionTurnCost {
  id: string;
  /** 1-based, in the order they ran. */
  n: number;
  at: number;
  /** The start of what the user asked; empty when the thread no longer has it. */
  prompt: string;
  /** The message in the thread, to go to it. */
  itemId: string | null;
  cost: number;
  calls: number;
  /** The part of the cost spent by sub-agents, and by howlness itself. */
  subagents: number;
  own: number;
  /** The context of the session's own first call, and the largest one. */
  contextStart: number;
  context: number;
  ms: number | null;
  end: 'done' | 'error' | 'aborted' | null;
  models: string[];
  parts: number[];
  /** What tool results filled its context, one figure per `TOOL_GROUPS` entry, in dollars. */
  tools: number[];
  /** The prompt cache had expired, so the whole context was paid for in full. */
  cold: boolean;
  /** The context was compacted or started fresh after this turn. */
  compacted: boolean;
}

export interface SessionCost {
  sessionId: string;
  backend: BackendId;
  /** The session's cost: its turns and what they started. */
  total: number;
  /** Known cost that no recorded call explains. */
  other: number;
  turns: SessionTurnCost[];
  parts: number[];
  /** What tool results filled the context, one figure per `TOOL_GROUPS` entry, in dollars. */
  tools: number[];
  /** The size of the first call: what this session held before any work. */
  start: number | null;
  /** A standing suggestion for the breakdown; the hint above the message box has its own rules. */
  hint: CostHint | null;
}

export interface CostInternal {
  id: string;
  name: string;
  /** Estimated tokens in the newest session that has it. */
  tokens: number;
  sessions: number;
  /** What carrying it cost in the period, in dollars, estimated. */
  cost: number;
  /** The last time its size changed. */
  change: { by: number; at: number } | null;
}

export interface CostInternals {
  backend: BackendId;
  version: string;
  from: number;
  to: number;
  /** A new session's first call, by what is in it; null before any session was measured. */
  start: { definitions: number; system: number; instructions: number } | null;
  instructions: CostInternal[];
  definitions: CostInternal[];
  system: CostInternal[];
  own: Array<{ kind: OwnWork; name: string; cost: number; calls: number }>;
}

/** What a cost review session may read: one workspace, or everything. */
export interface CostReview {
  level: 'workspace' | 'app';
  backend: BackendId;
  scopeId: string | null;
  from: number;
  to: number;
}
