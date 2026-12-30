import type { BackendId, OwnWork } from '@howlness/protocol';
import { tokensOfText, costsOf, type CallCosts, type CallTokens, type ContextSize } from './cost-split.js';
import { copilotLogFile, CopilotLogReader } from './copilot/usage-log.js';
import { leadRole } from './coordination.js';
import { UsageLedger, type StartLine } from './usage-ledger.js';

/** The part of a session record the cost of a call is filed under. */
export interface CostedSession {
  id: string;
  scopeId: string | null;
  backend?: BackendId;
  model?: string | null;
  thinking?: string;
  contextLimit?: number | null;
  contextTier?: string | null;
  smartCompact?: boolean;
  copilotSessionId?: string | null;
  parentId?: string | null;
  sideOf?: string | null;
  hookRun?: { hookId: string; sessionId: string | null } | null;
  kind?: string;
  reviewId?: string | null;
  groupId?: string | null;
  openspec?: { stage?: string | null } | null;
}

/** What PI reports for one call. */
export interface PiUsage {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: number;
  cost?: { total?: number; input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
}

const positive = (value: unknown): number => (Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0);

export function tokensOfUsage(usage: PiUsage): CallTokens {
  return [positive(usage.input), positive(usage.output), positive(usage.cacheRead), positive(usage.cacheWrite),
    typeof usage.reasoning === 'number' ? positive(usage.reasoning) : -1];
}

const costsOfUsage = (usage: PiUsage): CallCosts => [positive(usage.cost?.input), positive(usage.cost?.output), positive(usage.cost?.cacheRead), positive(usage.cost?.cacheWrite)];

const OWN_HOOKS: Record<string, OwnWork> = { 'auto-approve': 'auto-approval', 'session-tracker': 'tracker' };
const RUNS_KEPT = 60;
/** The CLI's clock and ours are the same machine's, but a call can be logged a moment before the turn is marked started. */
const CLOCK_SLACK_MS = 1000;

export type StartSizes = Pick<StartLine, 'instructions' | 'definitions' | 'system'>;

/**
 * Files every model call under the session the user sees, the turn it belongs to and the settings it ran with. A cost
 * record must never fail a turn, so nothing here throws.
 */
export class CostRecorder {
  readonly ledger: UsageLedger;
  readonly #session: (id: string) => CostedSession | null;
  readonly #version: string;
  readonly #runs = new Map<string, Array<{ id: string; at: number }>>();
  readonly #logs = new Map<string, CopilotLogReader>();
  /** Copilot: what a conversation was given with its first prompt, until its first call says how big the rest is. */
  readonly #starts = new Map<string, { instructions: Record<string, number>; ownTools: number; repo: number }>();

  constructor(options: { session: (id: string) => CostedSession | null; version: string; ledger?: UsageLedger }) {
    this.#session = options.session;
    this.#version = options.version;
    this.ledger = options.ledger ?? new UsageLedger();
  }

  #safely(work: () => void): void {
    try {
      work();
    } catch (error) {
      console.error(`[usage] could not record a model call: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  runStarted(session: string, id: string, at = Date.now()): void {
    const runs = this.#runs.get(session) ?? [];
    runs.push({ id, at });
    if (runs.length > RUNS_KEPT) runs.shift();
    this.#runs.set(session, runs);
  }

  runEnded(record: CostedSession, id: string, end: 'done' | 'error' | 'aborted', ms: number, reply?: string): void {
    this.#safely(() => {
      this.copilot(record);
      // Only the turns the user sees: a sub-agent's time is inside its parent's turn.
      if (this.owner(record).session !== record.id) return;
      this.ledger.add({ k: 'turn', t: Date.now(), s: record.id, r: id, ms, end, ...(reply ? { reply } : {}) });
    });
  }

  /** The session a call counts for: a sub-agent, a side chat and a hidden hook run belong to the one that started them. */
  owner(record: CostedSession): { session: string; root: CostedSession | null; own?: OwnWork; sub?: string } {
    let own: OwnWork | undefined;
    let current = record;
    for (let depth = 0; depth < 12; depth += 1) {
      if (current.hookRun) own ??= OWN_HOOKS[current.hookRun.hookId] ?? 'hook';
      const parentId: string | null = current.hookRun ? current.hookRun.sessionId : current.sideOf ?? current.parentId ?? null;
      if (!parentId) {
        if (current.hookRun) return { session: '', root: null, own, sub: record.id };
        break;
      }
      const parent = this.#session(parentId);
      if (!parent) return { session: parentId, root: null, own, sub: record.id };
      current = parent;
    }
    return { session: current.id, root: current, ...(own ? { own } : {}), ...(current.id === record.id ? {} : { sub: record.id }) };
  }

  #kind(record: CostedSession | null): string {
    if (!record) return 'Session';
    if (record.reviewId || record.groupId || record.kind === 'review') return 'PR review';
    const lead = leadRole(record as Parameters<typeof leadRole>[0]);
    if (lead) return lead === 'workspace-master' ? 'Workspace Master' : 'Change Master';
    return record.openspec?.stage ? 'OpenSpec step' : 'Session';
  }

  #runAt(session: string, at: number): string | null {
    const runs = this.#runs.get(session) ?? [];
    for (let index = runs.length - 1; index >= 0; index -= 1) if (runs[index]!.at <= at + CLOCK_SLACK_MS) return runs[index]!.id;
    return null;
  }

  #file(record: CostedSession, call: {
    at: number; backend: BackendId; model: string | null; effort: string | null; tokens: CallTokens; cost: number; costs: CallCosts;
    ms?: number | null; context?: ContextSize | null; turn?: string; subagent?: boolean; cli?: string; n?: number; own?: OwnWork;
  }): void {
    const owner = this.owner(record);
    const own = call.own ?? owner.own;
    const sub = owner.sub ?? (call.subagent ? `${record.id}:cli` : undefined);
    const limit = call.backend === 'copilot' ? record.contextTier : record.contextLimit;
    this.ledger.add({
      k: 'call', t: call.at, b: call.backend,
      w: owner.session ? (owner.root ?? record).scopeId : null,
      s: owner.session,
      ...(sub ? { sub } : {}),
      r: this.#runAt(owner.session, call.at) ?? call.turn ?? `call-${call.at}`,
      ...(own ? { own } : {}),
      kind: this.#kind(owner.root),
      m: call.model, e: call.effort,
      ...(limit ? { limit } : {}),
      ...(record.smartCompact === false ? { plain: true as const } : {}),
      u: call.tokens, c: call.cost, cu: costsOf(call.cost, call.tokens, call.costs),
      ...(call.ms ? { ms: Math.round(call.ms) } : {}),
      ...(call.context ? { x: call.context.parts, ...(call.context.parts[0] > 0 ? { g: call.context.tools } : {}) } : {}),
      ...(call.cli ? { cli: call.cli, n: call.n } : {}),
    });
  }

  /** One PI call of a session, compactions included. */
  pi(record: CostedSession, usage: PiUsage, options: { ms?: number; context?: ContextSize | null } = {}): void {
    // A message PI ended without a model answer (a failure, a stop) carries an empty usage.
    if (!positive(usage.cost?.total) && !positive(usage.input) && !positive(usage.output) && !positive(usage.cacheRead) && !positive(usage.cacheWrite)) return;
    this.#safely(() => this.#file(record, {
      at: Date.now(), backend: record.backend ?? 'openrouter', model: record.model ?? null, effort: record.thinking ?? null,
      tokens: tokensOfUsage(usage), cost: positive(usage.cost?.total), costs: costsOfUsage(usage), ms: options.ms, context: options.context,
    }));
  }

  /** A model call howlness made for itself on PI, for a session or for none. */
  own(kind: OwnWork, record: CostedSession | null, call: { backend: BackendId; model: string; usage?: PiUsage; ms?: number; system: string; prompt: string }): void {
    if (!call.usage) return;
    const usage = call.usage;
    this.#safely(() => this.#file(record ?? { id: '', scopeId: null }, {
      at: Date.now(), backend: call.backend, model: call.model, effort: null, own: kind,
      tokens: tokensOfUsage(usage), cost: positive(usage.cost?.total), costs: costsOfUsage(usage), ms: call.ms,
      context: { parts: [0, 0, 0, tokensOfText(call.system), tokensOfText(call.prompt)], tools: [] },
    }));
  }

  /** What howlness hands a Copilot conversation with its first prompt; measured against its first call. */
  copilotStart(sessionId: string, sizes: { instructions: Record<string, number>; ownTools: number; repo: number }): void {
    this.#starts.set(sessionId, sizes);
  }

  start(record: CostedSession, sizes: StartSizes): void {
    this.#safely(() => this.ledger.addStart({ k: 'start', t: Date.now(), b: record.backend ?? 'openrouter', s: record.id, v: this.#version, ...sizes }));
  }

  /** Files the calls the CLI logged since the last time. */
  copilot(record: CostedSession): void {
    const cli = record.copilotSessionId;
    if (record.backend !== 'copilot' || !cli) return;
    this.#safely(() => {
      let reader = this.#logs.get(cli);
      if (!reader) {
        const file = copilotLogFile(cli);
        if (!file) return;
        this.#logs.set(cli, reader = new CopilotLogReader(file));
      }
      const seen = this.ledger.seen(cli);
      for (const call of reader.read()) {
        if (call.n <= seen) continue;
        this.#file(record, {
          at: call.at, backend: 'copilot', model: call.model, effort: call.effort, tokens: call.tokens, cost: call.credits, costs: call.costs,
          ms: call.ms, context: call.context, turn: `${cli}#${call.turn}`, subagent: call.subagent, cli, n: call.n,
        });
        const start = call.subagent ? undefined : this.#starts.get(record.id);
        if (!start) continue;
        this.#starts.delete(record.id);
        const definitions = call.context.parts[2];
        const system = call.context.parts[3];
        const ownTools = Math.min(start.ownTools, definitions);
        const repo = Math.min(start.repo, system);
        this.start(record, {
          instructions: start.instructions,
          definitions: { howlness: ownTools, 'Copilot and its MCP servers': definitions - ownTools },
          system: { 'Repo instructions': repo, 'Copilot system prompt and skills': system - repo },
        });
      }
    });
  }

  /** The CLI conversation of a session is over: file the rest of its log and let go of it. */
  closeCopilot(record: CostedSession): void {
    this.copilot(record);
    if (record.copilotSessionId) this.#logs.delete(record.copilotSessionId);
    this.#starts.delete(record.id);
  }

  mark(sessionId: string, reply: string, value: -1 | 0 | 1): void {
    this.ledger.add({ k: 'mark', t: Date.now(), s: sessionId, reply, v: value });
  }
}
