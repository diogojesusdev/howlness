/**
 * What a turn cost and where the time went, kept next to the transcript so an agent can answer "why was that session
 * slow" with the log tools alone. The transcript shows what was said and which calls ran; it cannot show how long a
 * message waited in the queue, how long the model took to answer, which provider retries happened (those are notices,
 * not items) or whether the engine itself was too busy to serve the session. A `TurnClock` records those for one turn,
 * and `LoopLag` samples the engine's own event loop so a slow turn can be told apart from a slow machine.
 */

/** How many finished turns a session keeps. */
export const TURNS_KEPT = 20;

/** One finished turn. Times are milliseconds; `at` fields are ISO strings. */
export interface TurnRecord {
  /** 1-based count of the turns this session has run since it was created. */
  n: number;
  startedAt: string;
  /** Who wrote the prompt: absent for the user, `app` for the engine or another session. */
  from?: string;
  /** How long the prompt waited in the queue behind the previous turn. */
  queuedMs?: number;
  /** From the start request to the prompt being sent: waiting for the last turn to settle, composing, model changes. */
  prepMs: number;
  /** From the prompt being sent to the first thing the model or a tool did; null when nothing came before the end. */
  firstEventMs: number | null;
  durationMs: number;
  end: 'done' | 'aborted' | 'error';
  error?: string;
  /** Assistant messages the model finished in this turn. */
  modelCalls: number;
  toolCalls: number;
  toolsFailed: number;
  /** Wall time with at least one tool running (parallel calls count once). */
  toolWallMs: number;
  /** Provider retries and their reasons, in order (capped). */
  retries: Array<{ afterMs: number; text: string }>;
  /** Longest stall of the engine's event loop while the turn ran. */
  lagMaxMs: number;
}

/** A turn that has not ended yet: the record so far, and when anything last happened. */
export interface RunningTurn extends Omit<TurnRecord, 'end' | 'durationMs'> {
  runningMs: number;
  lastEventAgoMs: number;
  toolsRunning: number;
}

export interface TurnStart {
  n: number;
  from?: string;
  queuedMs?: number;
  prepMs: number;
}

const RETRIES_KEPT = 6;

export class TurnClock {
  #start: TurnStart;
  #startedAt: number;
  #first: number | null = null;
  #last: number;
  #modelCalls = 0;
  #toolCalls = 0;
  #toolsFailed = 0;
  #active = 0;
  #activeSince = 0;
  #toolWall = 0;
  #retries: TurnRecord['retries'] = [];
  #lagMax = 0;
  readonly #now: () => number;

  constructor(start: TurnStart, now: () => number = Date.now) {
    this.#now = now;
    this.#start = start;
    this.#startedAt = now();
    this.#last = this.#startedAt;
  }

  #touch(): number {
    const now = this.#now();
    if (this.#first === null) this.#first = now - this.#startedAt;
    this.#last = now;
    return now;
  }

  /** Any sign of life from the model (text, reasoning, a finished message). */
  activity(): void {
    this.#touch();
  }

  modelCall(): void {
    this.#modelCalls += 1;
    this.#touch();
  }

  toolStart(): void {
    const now = this.#touch();
    this.#toolCalls += 1;
    if (this.#active === 0) this.#activeSince = now;
    this.#active += 1;
  }

  toolEnd(ok: boolean): void {
    const now = this.#touch();
    if (!ok) this.#toolsFailed += 1;
    if (this.#active === 0) return;
    this.#active -= 1;
    if (this.#active === 0) this.#toolWall += now - this.#activeSince;
  }

  retry(text: string): void {
    if (this.#retries.length < RETRIES_KEPT) this.#retries.push({ afterMs: this.#now() - this.#startedAt, text: text.replace(/\s+/g, ' ').trim().slice(0, 200) });
  }

  lag(ms: number): void {
    if (ms > this.#lagMax) this.#lagMax = ms;
  }

  #record(): Omit<TurnRecord, 'end' | 'durationMs'> {
    const now = this.#now();
    return {
      n: this.#start.n,
      startedAt: new Date(this.#startedAt).toISOString(),
      ...(this.#start.from ? { from: this.#start.from } : {}),
      ...(this.#start.queuedMs !== undefined ? { queuedMs: Math.round(this.#start.queuedMs) } : {}),
      prepMs: Math.round(this.#start.prepMs),
      firstEventMs: this.#first === null ? null : Math.round(this.#first),
      modelCalls: this.#modelCalls,
      toolCalls: this.#toolCalls,
      toolsFailed: this.#toolsFailed,
      toolWallMs: Math.round(this.#toolWall + (this.#active > 0 ? now - this.#activeSince : 0)),
      retries: this.#retries,
      lagMaxMs: Math.round(this.#lagMax),
    };
  }

  snapshot(): RunningTurn {
    const now = this.#now();
    return { ...this.#record(), runningMs: now - this.#startedAt, lastEventAgoMs: now - this.#last, toolsRunning: this.#active };
  }

  end(end: TurnRecord['end'], error?: string): TurnRecord {
    const durationMs = Math.round(this.#now() - this.#startedAt);
    return { ...this.#record(), durationMs, end, ...(error ? { error: error.replace(/\s+/g, ' ').trim().slice(0, 300) } : {}) };
  }
}

/** Restores a stored turn list, dropping anything that is not shaped like a record. */
export function sanitizeTurns(value: unknown): TurnRecord[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is TurnRecord => !!entry && typeof entry === 'object' && typeof (entry as TurnRecord).n === 'number' && typeof (entry as TurnRecord).durationMs === 'number')
    .slice(-TURNS_KEPT);
}

export function pushTurn(turns: TurnRecord[], record: TurnRecord): TurnRecord[] {
  const next = [...turns, record];
  return next.length > TURNS_KEPT ? next.slice(next.length - TURNS_KEPT) : next;
}

/** The engine's event-loop stalls over the last minute, as a plain summary. */
export interface LagSummary {
  samples: number;
  maxMs: number;
  p95Ms: number;
  /** How many samples stalled by 100 ms or more. */
  stalls: number;
}

const SAMPLE_MS = 200;
const WINDOW_MS = 60_000;

/**
 * Samples how late a timer fires. One engine thread serves every session, so a long synchronous stretch (a big JSON
 * parse, a write, a tool result being built) delays all of them: the lag is what each running turn felt of that.
 */
export class LoopLag {
  #timer: NodeJS.Timeout | null = null;
  #expected = 0;
  #samples: Array<{ at: number; lag: number }> = [];
  #listeners = new Set<(lag: number) => void>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Starts sampling while anyone listens; `stop` ends it when the last listener leaves. */
  watch(listener: (lag: number) => void): () => void {
    this.#listeners.add(listener);
    this.#ensure();
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) this.#halt();
    };
  }

  #ensure(): void {
    if (this.#timer) return;
    this.#expected = this.#now() + SAMPLE_MS;
    this.#timer = setInterval(() => this.sample(), SAMPLE_MS);
    this.#timer.unref?.();
  }

  #halt(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** One tick; exposed so a test can drive it without waiting. */
  sample(): void {
    const now = this.#now();
    const lag = Math.max(0, now - this.#expected);
    this.#expected = now + SAMPLE_MS;
    this.#samples.push({ at: now, lag });
    const cut = now - WINDOW_MS;
    while (this.#samples.length && this.#samples[0]!.at < cut) this.#samples.shift();
    for (const listener of this.#listeners) listener(lag);
  }

  summary(): LagSummary {
    const lags = this.#samples.map((sample) => sample.lag).sort((a, b) => a - b);
    if (lags.length === 0) return { samples: 0, maxMs: 0, p95Ms: 0, stalls: 0 };
    return {
      samples: lags.length,
      maxMs: Math.round(lags[lags.length - 1]!),
      p95Ms: Math.round(lags[Math.min(lags.length - 1, Math.floor(lags.length * 0.95))]!),
      stalls: lags.filter((lag) => lag >= 100).length,
    };
  }
}

export const loopLag = new LoopLag();

function span(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${String(Math.floor(seconds % 60)).padStart(2, '0')}s`;
}

/** Where a finished turn's time went, in one phrase: the part an agent should look at first. */
export function turnVerdict(turn: Pick<TurnRecord, 'durationMs' | 'toolWallMs' | 'retries' | 'lagMaxMs' | 'queuedMs' | 'prepMs' | 'firstEventMs'>): string {
  const parts: string[] = [];
  if (turn.durationMs >= 5000 || (turn.queuedMs ?? 0) >= 5000) {
    if (turn.queuedMs && turn.queuedMs >= 5000 && turn.queuedMs >= turn.durationMs) parts.push('mostly waiting in the queue');
    else if (turn.toolWallMs >= turn.durationMs * 0.6) parts.push('mostly tools');
    else if (turn.retries.length) parts.push('provider retries');
    else if (turn.firstEventMs !== null && turn.firstEventMs >= turn.durationMs * 0.5) parts.push('mostly waiting for the first model output');
    else parts.push('mostly model time');
  }
  if (turn.prepMs >= 3000) parts.push(`slow start (${span(turn.prepMs)} before the prompt was sent)`);
  if (turn.lagMaxMs >= 1000) parts.push(`the engine itself stalled up to ${span(turn.lagMaxMs)}`);
  return parts.join('; ');
}

function turnLine(turn: TurnRecord): string {
  const bits = [
    `#${turn.n} ${turn.startedAt}${turn.from ? ` from ${turn.from}` : ''}`,
    turn.queuedMs !== undefined ? `queued ${span(turn.queuedMs)}` : '',
    `start ${span(turn.prepMs)}`,
    `first output ${turn.firstEventMs === null ? 'never' : span(turn.firstEventMs)}`,
    `took ${span(turn.durationMs)}`,
    `${turn.modelCalls} model call${turn.modelCalls === 1 ? '' : 's'}`,
    `${turn.toolCalls} tool call${turn.toolCalls === 1 ? '' : 's'}${turn.toolCalls ? ` (${span(turn.toolWallMs)} running${turn.toolsFailed ? `, ${turn.toolsFailed} failed` : ''})` : ''}`,
    turn.retries.length ? `${turn.retries.length} provider retr${turn.retries.length === 1 ? 'y' : 'ies'}` : '',
    turn.lagMaxMs >= 100 ? `engine stall ${span(turn.lagMaxMs)}` : '',
    `ended ${turn.end}`,
  ].filter(Boolean);
  const verdict = turnVerdict(turn);
  const lines = [`- ${bits.join(' · ')}${verdict ? ` → ${verdict}` : ''}`];
  for (const retry of turn.retries) lines.push(`    retry after ${span(retry.afterMs)}: ${retry.text}`);
  if (turn.error) lines.push(`    error: ${turn.error}`);
  return lines.join('\n');
}

/** The "Turns" part of read_session diagnostics. */
export function turnsText(turns: TurnRecord[], running: RunningTurn | null, lag: LagSummary | null): string {
  const lines: string[] = [];
  if (turns.length || running) {
    lines.push(`Turns (last ${turns.length}${running ? ' + the one running' : ''}; queue wait, start, time to first output, tool time, provider retries, engine stalls):`);
    for (const turn of turns) lines.push(turnLine(turn));
    if (running) {
      const state = running.firstEventMs === null
        ? `no model output yet after ${span(running.runningMs)}`
        : running.toolsRunning
          ? `${running.toolsRunning} tool call${running.toolsRunning === 1 ? '' : 's'} running, last activity ${span(running.lastEventAgoMs)} ago`
          : `last activity ${span(running.lastEventAgoMs)} ago`;
      lines.push(`- #${running.n} ${running.startedAt}${running.from ? ` from ${running.from}` : ''} · RUNNING for ${span(running.runningMs)} · ${state} · ${running.modelCalls} model calls, ${running.toolCalls} tool calls${running.retries.length ? `, ${running.retries.length} provider retries (latest: ${running.retries[running.retries.length - 1]!.text})` : ''}`);
    }
    const slow = [...turns].sort((a, b) => b.durationMs - a.durationMs)[0];
    if (turns.length > 1 && slow && slow.durationMs >= 10_000) lines.push(`Slowest finished turn: #${slow.n}, ${span(slow.durationMs)}.`);
  }
  if (lag && lag.samples) {
    lines.push(`Engine event loop, last minute (all sessions share one thread): worst stall ${span(lag.maxMs)}, p95 ${span(lag.p95Ms)}, ${lag.stalls} stall${lag.stalls === 1 ? '' : 's'} of 100ms or more.${lag.maxMs >= 1000 ? ' A stall that long delays every session, not only this one.' : ''}`);
  }
  return lines.join('\n');
}
