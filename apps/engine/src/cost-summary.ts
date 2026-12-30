import type {
  BackendId, CostBar, CostBucket, CostCell, CostGroup, CostHint, CostInternal, CostInternals, CostRow, CostSummary, OwnWork, SessionCost, SessionTurnCost,
} from '@howlness/protocol';
import { COST_PARTS, OWN_WORK, TOOL_GROUPS } from '@howlness/protocol';
import { dollarsOf, partsOf, promptOf, type CallLine, type StartLine, type UsageLedger } from './usage-ledger.js';

/** The figures of the cost views, made from the ledger. Pure: names and what still exists come in as `CostNames`. */

export interface CostNames {
  /** The title of a session that still exists, else null. `clearedAt`: what came before belongs to a deleted conversation. */
  session(id: string): { title: string; clearedAt: number | null } | null;
  workspace(id: string | null): string | null;
}

export const OWN_NAMES: Record<OwnWork, string> = {
  'auto-approval': 'Auto approval checks', hook: 'Hooks', summary: 'Hand-off summaries', tracker: 'Sessions Tracker',
};
export const DELETED = 'deleted';
const HOUR = 3_600_000;

/** `bucket` steps from `t` in local time, so a day is a day over a clock change too. */
export function step(t: number, count: number, bucket: CostBucket): number {
  const date = new Date(t);
  if (bucket === 'hour') return t + count * HOUR;
  if (bucket === 'day') date.setDate(date.getDate() + count);
  else date.setMonth(date.getMonth() + count);
  return date.getTime();
}

const MAX_BARS = 400;
/** The bars from `from` up to `to`; the last one is cut at `to`. */
export function edges(from: number, to: number, bucket: CostBucket): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  for (let index = 0; index < MAX_BARS; index += 1) {
    const start = step(from, index, bucket);
    if (start >= to) break;
    out.push({ from: start, to: Math.min(to, step(from, index + 1, bucket)) });
  }
  return out;
}

const barAt = (bars: Array<{ from: number; to: number }>, t: number): number => {
  let low = 0;
  let high = bars.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (t < bars[middle]!.from) high = middle - 1;
    else if (t >= bars[middle]!.to) low = middle + 1;
    else return middle;
  }
  return -1;
};

/** Adds up calls per bar, counting each turn once, in the bar of its first call. */
class Cells {
  readonly #cells = new Map<number, CostCell>();
  readonly #turns = new Set<string>();
  cost = 0;

  add(call: CallLine, bar: number, turnMs: number | undefined, failed = false): void {
    let cell = this.#cells.get(bar);
    if (!cell) this.#cells.set(bar, cell = { bar, cost: 0, turns: 0, calls: 0, context: 0, ms: 0, timed: 0, failed: 0, parts: COST_PARTS.map(() => 0) });
    const cost = dollarsOf(call.b, call.c);
    this.cost += cost;
    cell.cost += cost;
    cell.calls += 1;
    cell.context += promptOf(call);
    partsOf(call).forEach((value, index) => { cell.parts[index]! += value; });
    // howlness's own calls serve a turn or no turn at all: they are never one by themselves.
    if (call.own || this.#turns.has(call.r)) return;
    this.#turns.add(call.r);
    cell.turns += 1;
    if (failed) cell.failed += 1;
    if (turnMs !== undefined) {
      cell.ms += turnMs;
      cell.timed += 1;
    }
  }

  get turns(): Set<string> {
    return this.#turns;
  }

  list(): CostCell[] {
    return [...this.#cells.values()].sort((a, b) => a.bar - b.bar);
  }
}

const shortModel = (model: string | null): string => (model ? model.split('/').pop()! : 'Unknown model');
export const setupOf = (call: CallLine): string => `${shortModel(call.m)}${call.e && call.e !== 'off' ? ` · ${call.e}` : ''}`;
const compact = (value: number): string => (value >= 1_000_000 ? `${Number((value / 1_000_000).toFixed(1))}M` : `${Math.round(value / 1000)}K`);
const contextOf = (call: CallLine): string => (typeof call.limit === 'number' ? `${compact(call.limit)} limit`
  : call.limit === 'long_context' ? 'Long context' : call.limit ? 'Default context' : 'No limit set');

/** The setup that cost the most among some calls: what a row says it ran with. */
function mainSetup(calls: Map<string, number>): string | undefined {
  return [...calls].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export interface SummaryQuery {
  backend: BackendId;
  /** One workspace, or null for the whole app. */
  workspace: string | null;
  from: number;
  to: number;
  bucket: CostBucket;
}

export function summarize(ledger: UsageLedger, names: CostNames, query: SummaryQuery): CostSummary {
  const { backend, workspace, from, to, bucket } = query;
  const bars = edges(from, to, bucket);
  const beforeFrom = step(from, -bars.length, bucket);
  const beforeBars = edges(beforeFrom, from, bucket);
  const inScope = (call: CallLine) => workspace === null || call.w === workspace;
  const since = ledger.since(backend);

  const total = new Cells();
  const own = new Cells();
  const wasted = new Cells();
  const topOf = bars.map(() => new Map<string, number>());
  const groups: Record<CostGroup, Map<string, { name: string; cells: Cells; setups?: Map<string, number>; open?: boolean }>> = {
    sessions: new Map(), workspaces: new Map(), kinds: new Map(), models: new Map(), contexts: new Map(), smart: new Map(),
  };
  const sessionOf = new Map<string, { title: string; clearedAt: number | null } | null>();
  const shown = (call: CallLine) => {
    if (!sessionOf.has(call.s)) sessionOf.set(call.s, names.session(call.s));
    const session = sessionOf.get(call.s)!;
    return session && !(session.clearedAt !== null && call.t < session.clearedAt) ? session : null;
  };

  for (const call of ledger.between(from, to, backend)) {
    if (!inScope(call)) continue;
    const bar = barAt(bars, call.t);
    if (bar < 0) continue;
    const turn = ledger.turns.get(call.r);
    const failed = !!turn && turn.end !== 'done';
    const put = (group: CostGroup, id: string, name: string) => {
      let row = groups[group].get(id);
      if (!row) groups[group].set(id, row = { name, cells: new Cells() });
      row.cells.add(call, bar, turn?.ms, failed);
      return row;
    };
    total.add(call, bar, turn?.ms, failed);
    const session = shown(call);
    // howlness's own calls that belong to no session have a row of their own among the kinds of work.
    if (call.s) {
      const row = put('sessions', session ? call.s : DELETED, session ? session.title : 'Deleted sessions');
      if (session) row.open = true;
      const setups = row.setups ??= new Map();
      if (session && !call.own) setups.set(setupOf(call), (setups.get(setupOf(call)) ?? 0) + call.c);
      topOf[bar]!.set(row.name, (topOf[bar]!.get(row.name) ?? 0) + call.c);
    }
    put('workspaces', call.w ?? '', names.workspace(call.w) ?? (call.w ? 'Removed workspaces' : 'No workspace'));
    put('kinds', call.own ? `own:${call.own}` : call.kind, call.own ? OWN_NAMES[call.own] : call.kind);
    if (!call.own) {
      put('models', setupOf(call), setupOf(call));
      put('contexts', contextOf(call), contextOf(call));
      put('smart', call.plain ? 'off' : 'on', call.plain ? 'Smart compact off' : 'Smart compact on');
    } else own.add(call, bar, undefined);
    if (failed) wasted.add(call, bar, turn.ms, true);
  }

  const marksOfTurn = new Map<string, number>();
  for (const turn of ledger.turns.values()) {
    const mark = turn.reply ? ledger.marks.get(turn.reply) : undefined;
    if (mark && mark.v !== 0) marksOfTurn.set(turn.r, mark.v);
  }
  const rows = (group: CostGroup): CostRow[] => [...groups[group]].map(([id, row]) => {
    let up = 0;
    let down = 0;
    if (marksOfTurn.size) for (const id of row.cells.turns) {
      const mark = marksOfTurn.get(id);
      if (mark === 1) up += 1;
      else if (mark === -1) down += 1;
    }
    const note = row.setups ? mainSetup(row.setups) : undefined;
    return { cost: row.cells.cost, row: { id, name: row.name, ...(note ? { note } : {}), ...(row.open ? { open: true } : {}), ...(up ? { up } : {}), ...(down ? { down } : {}), cells: row.cells.list() } };
  }).sort((a, b) => b.cost - a.cost).map((entry) => entry.row);

  const costs = bars.map(() => 0);
  for (const cell of total.list()) costs[cell.bar] = cell.cost;
  const before = beforeBars.map(() => 0);
  for (const call of ledger.between(beforeFrom, from, backend)) {
    const bar = inScope(call) ? barAt(beforeBars, call.t) : -1;
    if (bar >= 0) before[bar]! += dollarsOf(call.b, call.c);
  }
  return {
    backend, bucket, from, to, since,
    bars: bars.map((bar, index): CostBar => ({ ...bar, cost: costs[index]!, top: mainSetup(topOf[index]!) ?? null })),
    before: { from: beforeFrom, to: from, bars: before, complete: since !== null && since <= beforeFrom },
    total: total.list(),
    groups: { sessions: rows('sessions'), workspaces: rows('workspaces'), kinds: rows('kinds'), models: rows('models'), contexts: rows('contexts'), smart: rows('smart') },
    own: own.list(),
    wasted: wasted.list(),
  };
}

/** A context this large makes a turn costly whatever it is about. */
export const LARGE_CONTEXT = 150_000;
const COLD_CONTEXT = 30_000;
export const HINT_TURN_DOLLARS = 1;
const HINT_TIMES_USUAL = 3;
const SMART_CONTEXT = 100_000;

export interface SessionFacts {
  id: string;
  backend: BackendId;
  /** The cost the session itself shows, in dollars, and that of its sub-agents. */
  known: number;
  /** Calls before this belong to a conversation the user deleted. */
  clearedAt: number | null;
  /** What the user wrote, oldest first. */
  prompts: Array<{ id: string; at: number; text: string }>;
  compactions: number[];
  smartCompact: boolean;
  /** The limit in force: tokens on PI, the tier on Copilot. */
  limit: number | string | null;
  /** What the model holds now. */
  context: number;
  window: number | null;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)]! : 0;
};

export function sessionCost(ledger: UsageLedger, facts: SessionFacts): SessionCost {
  const calls = ledger.ofSession(facts.id).filter((call) => facts.clearedAt === null || call.t >= facts.clearedAt);
  const byTurn = new Map<string, CallLine[]>();
  for (const call of calls) {
    const list = byTurn.get(call.r);
    if (list) list.push(call);
    else byTurn.set(call.r, [call]);
  }
  const parts = COST_PARTS.map(() => 0);
  const tools = TOOL_GROUPS.map(() => 0);
  let total = 0;
  const starts = [...byTurn.values()].map((list) => list[0]!.t - (list[0]!.ms ?? 0));
  const turns = [...byTurn].map(([id, list], index): SessionTurnCost => {
    const at = starts[index]!;
    const next = starts[index + 1] ?? Infinity;
    const record = ledger.turns.get(id);
    const main = list.filter((call) => !call.sub && !call.own);
    const last = list[list.length - 1]!;
    const turn: SessionTurnCost = {
      id, n: index + 1, at, prompt: '', itemId: null, cost: 0, calls: list.length, subagents: 0, own: 0,
      contextStart: main[0] ? promptOf(main[0]) : 0,
      context: Math.max(0, ...main.map(promptOf)),
      ms: record?.ms ?? (last.t > at ? last.t - at : null),
      end: record?.end ?? null,
      models: [...new Set(main.map(setupOf))],
      parts: COST_PARTS.map(() => 0),
      tools: TOOL_GROUPS.map(() => 0),
      cold: index > 0 && !!main[0] && main[0].u[2] === 0 && promptOf(main[0]) >= COLD_CONTEXT,
      compacted: facts.compactions.some((time) => time >= at && time < next),
    };
    // The message a turn answers is the last one written before its first call came back.
    const prompt = [...facts.prompts].reverse().find((item) => item.at <= list[0]!.t);
    if (prompt && (index === 0 || prompt.at >= starts[index - 1]!)) {
      turn.prompt = prompt.text;
      turn.itemId = prompt.id;
    }
    for (const call of list) {
      const cost = dollarsOf(call.b, call.c);
      turn.cost += cost;
      if (call.own) turn.own += cost;
      else if (call.sub) turn.subagents += cost;
      const split = partsOf(call);
      split.forEach((value, part) => {
        turn.parts[part]! += value;
        parts[part]! += value;
      });
      const results = call.g?.reduce((sum, value) => sum + value, 0) ?? 0;
      if (results > 0) call.g!.forEach((value, group) => {
        const share = (value / results) * split[0]!;
        tools[group]! += share;
        turn.tools[group]! += share;
      });
    }
    total += turn.cost;
    return turn;
  });
  const first = calls.find((call) => !call.sub && !call.own);
  const other = Math.max(0, facts.known - total);
  return {
    sessionId: facts.id, backend: facts.backend, total: total + (other > 0.005 ? other : 0), other: other > 0.005 ? other : 0,
    turns, parts, tools, start: first ? promptOf(first) : null,
    hint: costHint(turns, facts, turns.length ? turns.reduce((a, b) => (b.cost > a.cost ? b : a)) : null, false, true),
  };
}

const dollars = (value: number): string => `$${value.toFixed(2)}`;
/** What "Lower context limit" sets on PI. */
export const LOWER_LIMIT = 100_000;
const canLower = (facts: SessionFacts): boolean => (facts.backend === 'copilot'
  ? facts.limit === 'long_context'
  : (typeof facts.limit === 'number' ? facts.limit : facts.window ?? Infinity) > LOWER_LIMIT * 1.5);

/**
 * The one thing worth telling the user about cost now, or null. Every hint is something the user can do, with a button that
 * does it. `turn` is the turn it is about (the last one, or the costliest for the breakdown).
 */
export function costHint(turns: SessionTurnCost[], facts: SessionFacts, turn: SessionTurnCost | null, cold: boolean, breakdown = false): CostHint | null {
  if (turn && turn.cost >= HINT_TURN_DOLLARS && turn.context > LARGE_CONTEXT && canLower(facts)) {
    const usual = median(turns.filter((item) => item !== turn).map((item) => item.cost));
    if (usual === 0 || turn.cost >= usual * HINT_TIMES_USUAL) {
      return {
        kind: 'lower-context',
        limit: facts.backend === 'copilot' ? 'default' : LOWER_LIMIT,
        text: `${breakdown ? `Turn ${turn.n}` : 'That turn'} cost ${dollars(turn.cost)}, mostly from re-reading a large context. A smaller limit would cap that, but the agent may forget earlier details.`,
      };
    }
  }
  if (facts.smartCompact) return null;
  if (cold && facts.context > LARGE_CONTEXT) {
    return { kind: 'carry-over', text: `Your next message sends ${compact(facts.context)} tokens of earlier work again, at full price. A new session or a compact is cheaper if it is about something else.` };
  }
  if (facts.context > SMART_CONTEXT) {
    return { kind: 'smart-compact', text: `Smart compact is off and the context is at ${compact(facts.context)} tokens. Turning it on drops old tool output when that costs less.` };
  }
  return null;
}

const INSTRUCTION_KINDS = ['instructions', 'definitions', 'system'] as const;

export function internals(ledger: UsageLedger, query: { backend: BackendId; from: number; to: number; version: string }): CostInternals {
  ledger.load();
  const starts = ledger.starts.filter((line) => line.b === query.backend).sort((a, b) => a.t - b.t);
  const bySession = new Map<string, StartLine>();
  for (const line of starts) bySession.set(line.s, line);
  // What one token carried through a session's calls cost: the money spent on reading, over the tokens read.
  const price = new Map<string, number>();
  const own = new Map<OwnWork, { cost: number; calls: number }>();
  for (const call of ledger.between(query.from, query.to, query.backend)) {
    if (call.own) {
      const entry = own.get(call.own) ?? { cost: 0, calls: 0 };
      own.set(call.own, { cost: entry.cost + dollarsOf(call.b, call.c), calls: entry.calls + 1 });
      continue;
    }
    const prompt = promptOf(call);
    const id = call.sub ?? call.s;
    if (prompt > 0) price.set(id, (price.get(id) ?? 0) + dollarsOf(call.b, call.cu[0] + call.cu[2] + call.cu[3]) / prompt);
  }
  const list = (kind: typeof INSTRUCTION_KINDS[number]): CostInternal[] => {
    const items = new Map<string, CostInternal>();
    for (const line of starts) {
      for (const [name, tokens] of Object.entries(line[kind])) {
        const item = items.get(name);
        if (!item) items.set(name, { id: name, name, tokens, sessions: 0, cost: 0, change: null });
        else if (item.tokens !== tokens) {
          item.change = { by: tokens - item.tokens, at: line.t };
          item.tokens = tokens;
        }
      }
    }
    for (const [id, line] of bySession) {
      const cost = price.get(id);
      if (cost === undefined) continue;
      for (const [name, tokens] of Object.entries(line[kind])) {
        const item = items.get(name)!;
        item.sessions += 1;
        item.cost += tokens * cost;
      }
    }
    return [...items.values()].sort((a, b) => b.tokens - a.tokens);
  };
  const newest = starts[starts.length - 1];
  const sum = (record: Record<string, number>) => Object.values(record).reduce((all, value) => all + value, 0);
  return {
    backend: query.backend, version: query.version, from: query.from, to: query.to,
    start: newest ? { definitions: sum(newest.definitions), system: sum(newest.system), instructions: sum(newest.instructions) } : null,
    instructions: list('instructions'), definitions: list('definitions'), system: list('system'),
    own: OWN_WORK.map((kind) => ({ kind, name: OWN_NAMES[kind], cost: own.get(kind)?.cost ?? 0, calls: own.get(kind)?.calls ?? 0 })),
  };
}

const cents = (value: number): number => Number(value.toFixed(4));
const named = (values: number[], names: readonly string[]): Record<string, number> => Object.fromEntries(values.map((value, index) => [names[index]!, cents(value)]));

/** A row's figures over all its bars, small enough to hand to a model. */
function figures(cells: CostCell[]): Record<string, unknown> {
  const sum = { cost: 0, turns: 0, calls: 0, context: 0, ms: 0, timed: 0, failed: 0, parts: COST_PARTS.map(() => 0) };
  for (const cell of cells) {
    for (const key of ['cost', 'turns', 'calls', 'context', 'ms', 'timed', 'failed'] as const) sum[key] += cell[key];
    cell.parts.forEach((value, index) => { sum.parts[index]! += value; });
  }
  return {
    cost_usd: cents(sum.cost), turns: sum.turns, model_calls: sum.calls,
    cost_per_turn_usd: sum.turns ? cents(sum.cost / sum.turns) : null,
    average_context_tokens: sum.calls ? Math.round(sum.context / sum.calls) : null,
    failed_or_stopped_turns: sum.failed,
    average_turn_seconds: sum.timed ? Math.round(sum.ms / sum.timed / 1000) : null,
    paid_for_usd: named(sum.parts, COST_PARTS),
  };
}

/** What `read_costs` answers: the same figures as the page, without the per-bar detail. */
export function summaryForAgent(summary: CostSummary, limit: number): Record<string, unknown> {
  const rows = (list: CostRow[]) => ({
    ...(list.length > limit ? { left_out: list.length - limit } : {}),
    rows: list.slice(0, limit).map((row) => ({
      ...(row.open ? { session_id: row.id } : {}), name: row.name, ...(row.note ? { setup: row.note } : {}),
      ...(row.up || row.down ? { thumbs_up: row.up ?? 0, thumbs_down: row.down ?? 0 } : {}), ...figures(row.cells),
    })),
  });
  return {
    backend: summary.backend, from: new Date(summary.from).toISOString(), to: new Date(summary.to).toISOString(),
    recorded_since: summary.since === null ? null : new Date(summary.since).toISOString(),
    note: 'paid_for_usd is estimated from the length of what was in the context; every other figure is what the backend reported.',
    total: figures(summary.total),
    period_before_usd: summary.before.complete ? cents(summary.before.bars.reduce((sum, value) => sum + value, 0)) : null,
    howlness_own_calls: figures(summary.own), stopped_or_failed_turns: figures(summary.wasted),
    per_bar: summary.bars.map((bar) => ({ from: new Date(bar.from).toISOString(), cost_usd: cents(bar.cost) })).filter((bar) => bar.cost_usd > 0),
    sessions: rows(summary.groups.sessions), workspaces: rows(summary.groups.workspaces), kinds_of_work: rows(summary.groups.kinds),
    models: rows(summary.groups.models), context_limits: rows(summary.groups.contexts), smart_compact: rows(summary.groups.smart),
  };
}

export function sessionForAgent(cost: SessionCost, limit: number): Record<string, unknown> {
  return {
    session_id: cost.sessionId, cost_usd: cents(cost.total), not_recorded_by_turn_usd: cents(cost.other), first_call_tokens: cost.start,
    paid_for_usd: named(cost.parts, COST_PARTS), tool_results_usd: named(cost.tools, TOOL_GROUPS),
    ...(cost.turns.length > limit ? { left_out: cost.turns.length - limit } : {}),
    costliest_turns: [...cost.turns].sort((a, b) => b.cost - a.cost).slice(0, limit).map((turn) => ({
      turn: turn.n, at: new Date(turn.at).toISOString(), asked: turn.prompt, cost_usd: cents(turn.cost), model_calls: turn.calls,
      subagents_usd: cents(turn.subagents), howlness_own_usd: cents(turn.own), largest_context_tokens: turn.context,
      seconds: turn.ms === null ? null : Math.round(turn.ms / 1000), end: turn.end, setups: turn.models,
      prompt_cache_had_expired: turn.cold, compacted_after: turn.compacted, paid_for_usd: named(turn.parts, COST_PARTS),
    })),
  };
}
