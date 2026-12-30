import fs from 'node:fs';
import path from 'node:path';
import type { BackendId, OwnWork } from '@howlness/protocol';
import { splitCost, type CallCosts, type CallTokens, type ContextParts } from './cost-split.js';
import { paths } from './paths.js';

/**
 * The record behind every cost view: one line per model call, finished turn, measured session start and reply mark, in one
 * file per month. Lines are only ever added, and hold numbers, ids and kinds of tool, never what anyone wrote. A session that
 * is deleted leaves its lines, so workspace and app totals do not drop (ADR-0115).
 */

export interface CallLine {
  k: 'call';
  /** When the call ended (ms). */
  t: number;
  b: BackendId;
  /** The workspace. */
  w: string | null;
  /** The session the user sees: a sub-agent's calls belong to the session that started it. */
  s: string;
  /** The sub-agent that made it, when it was one. */
  sub?: string;
  /** The turn of the session `s` it belongs to. */
  r: string;
  own?: OwnWork;
  /** What kind of session it was: "Session", "PR review"… */
  kind: string;
  m: string | null;
  e: string | null;
  /** The context limit in force: tokens on PI, the tier on Copilot; null is the model's own. */
  limit?: number | string | null;
  /** Smart compact was off. */
  plain?: true;
  u: CallTokens;
  /** Dollars, or credits on Copilot. */
  c: number;
  /** The cost by kind of token, in the same unit. */
  cu: CallCosts;
  ms?: number;
  x?: ContextParts;
  /** Tool results in the context by `TOOL_GROUPS`. */
  g?: number[];
  /** Copilot: the CLI session and the call's place in its log, so a call is never counted twice. */
  cli?: string;
  n?: number;
}

export interface TurnLine {
  k: 'turn';
  t: number;
  s: string;
  r: string;
  ms: number;
  end: 'done' | 'error' | 'aborted';
  /** The turn's final reply, which a mark names. */
  reply?: string;
}

/** What a session held before any work, by part, in estimated tokens. Written when it changes. */
export interface StartLine {
  k: 'start';
  t: number;
  b: BackendId;
  s: string;
  v: string;
  /** Section or source name to tokens. */
  instructions: Record<string, number>;
  definitions: Record<string, number>;
  system: Record<string, number>;
}

export interface MarkLine {
  k: 'mark';
  t: number;
  s: string;
  reply: string;
  v: -1 | 0 | 1;
}

export type LedgerLine = CallLine | TurnLine | StartLine | MarkLine;

const CREDITS_PER_DOLLAR = 100;
/** ADR-0099: one Copilot credit is a cent. */
export const creditsToDollars = (credits: number): number => credits / CREDITS_PER_DOLLAR;
/** A call's cost in dollars. */
export const dollarsOf = (backend: BackendId, amount: number): number => (backend === 'copilot' ? creditsToDollars(amount) : amount);

const split = new WeakMap<CallLine, number[]>();
/** The call's cost by `COST_PARTS`, in dollars. */
export function partsOf(call: CallLine): number[] {
  let parts = split.get(call);
  if (!parts) split.set(call, parts = splitCost(call.cu, call.u, call.x).map((value) => dollarsOf(call.b, value)));
  return parts;
}

export const promptOf = (call: CallLine): number => call.u[0] + call.u[2] + call.u[3];

const monthOf = (t: number): string => {
  const date = new Date(t);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};

const round = (value: number): number => Number(value.toFixed(7));

export class UsageLedger {
  readonly #dir: string;
  #loaded = false;
  readonly calls: CallLine[] = [];
  readonly turns = new Map<string, TurnLine>();
  readonly starts: StartLine[] = [];
  /** The latest mark per reply. */
  readonly marks = new Map<string, MarkLine>();
  /** The last call of each CLI session that is in the ledger. */
  #seen = new Map<string, number>();
  #bySession = new Map<string, CallLine[]>();
  #lastStart = new Map<string, string>();
  #writeFailed = false;

  constructor(dir = paths.usageLedger()) {
    this.#dir = dir;
  }

  /** Reads the files once, on first use. */
  load(): this {
    if (this.#loaded) return this;
    this.#loaded = true;
    let files: string[] = [];
    try {
      files = fs.readdirSync(this.#dir).filter((name) => /^\d{4}-\d{2}\.jsonl$/.test(name)).sort();
    } catch {
      return this;
    }
    for (const name of files) {
      const file = path.join(this.#dir, name);
      const text = fs.readFileSync(file, 'utf8');
      // The engine died in the middle of a line: close it, so the next one does not join it.
      if (text && !text.endsWith('\n')) fs.appendFileSync(file, '\n');
      for (const line of text.split('\n')) {
        if (!line) continue;
        try {
          this.#take(JSON.parse(line) as LedgerLine);
        } catch {
          // a damaged line loses one call, not the history
        }
      }
    }
    return this;
  }

  #take(line: LedgerLine): void {
    switch (line.k) {
      case 'call': {
        this.calls.push(line);
        const own = this.#bySession.get(line.s);
        if (own) own.push(line);
        else this.#bySession.set(line.s, [line]);
        if (line.cli && line.n) this.#seen.set(line.cli, Math.max(this.#seen.get(line.cli) ?? 0, line.n));
        return;
      }
      case 'turn': this.turns.set(line.r, line); return;
      case 'start':
        this.starts.push(line);
        this.#lastStart.set(line.s, startKey(line));
        return;
      case 'mark': this.marks.set(line.reply, line); return;
      default:
    }
  }

  add(line: LedgerLine): void {
    this.load();
    if (line.k === 'call') {
      line.c = round(line.c);
      line.cu = line.cu.map(round) as CallCosts;
    }
    this.#take(line);
    try {
      fs.mkdirSync(this.#dir, { recursive: true });
      fs.appendFileSync(path.join(this.#dir, `${monthOf(line.t)}.jsonl`), `${JSON.stringify(line)}\n`);
      this.#writeFailed = false;
    } catch (error) {
      if (!this.#writeFailed) console.error(`[usage] could not save the usage record: ${error instanceof Error ? error.message : String(error)}`);
      this.#writeFailed = true;
    }
  }

  /** Records what a session started with, unless its last record says the same. */
  addStart(line: StartLine): void {
    this.load();
    if (this.#lastStart.get(line.s) !== startKey(line)) this.add(line);
  }

  /** How many calls of a CLI session are recorded already. */
  seen(cli: string): number {
    this.load();
    return this.#seen.get(cli) ?? 0;
  }

  ofSession(id: string): CallLine[] {
    this.load();
    return [...this.#bySession.get(id) ?? []].sort((a, b) => a.t - b.t);
  }

  /** The calls of one backend in a period, oldest first. */
  between(from: number, to: number, backend: BackendId): CallLine[] {
    this.load();
    return this.calls.filter((call) => call.b === backend && call.t >= from && call.t < to).sort((a, b) => a.t - b.t);
  }

  since(backend: BackendId): number | null {
    this.load();
    let first: number | null = null;
    for (const call of this.calls) if (call.b === backend && (first === null || call.t < first)) first = call.t;
    return first;
  }
}

const startKey = (line: StartLine): string => JSON.stringify([line.b, line.v, line.instructions, line.definitions, line.system]);
