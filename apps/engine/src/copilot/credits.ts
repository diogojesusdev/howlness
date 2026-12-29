import fs from 'node:fs';
import path from 'node:path';
import { copilotHome } from './resources.js';

/**
 * AI credits of a Copilot CLI session, read from its own `events.jsonl`. Ported from the legacy tool
 * (`pr-notifier/src/copilot/sessionMetrics.js` + `sessionCredits.js`) so both apps report the same number.
 *
 * 1 AI credit = 1e9 nano AIU. The CLI reports it three ways:
 *  - every `session.usage_record` (one per model call, sub-agents included) has `usage.copilotUsage.totalNanoAiu`,
 *    the cost of THAT call only (a delta), written as soon as the call ends;
 *  - `session.usage_checkpoint` has the running total of the session, but is written only now and then, so it lags
 *    behind and is missing until the first one lands;
 *  - `session.shutdown` has the total of the session (resumes included) when the CLI exits; the last one counts.
 * The live total is the larger of the sum of the records and the last checkpoint. `totalPremiumRequests` is the old
 * unit (a request count, not credits) and is only a last resort.
 */

const NANO = 1e9;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const round = (value: number) => Math.round(value * 1000) / 1000;

const finiteNano = (value: unknown): number | null => {
  const nano = value == null ? Number.NaN : Number(value);
  return Number.isFinite(nano) && nano >= 0 ? nano : null;
};

/** The credits in the lines of an events.jsonl, or null when the log has no usage at all. */
export function creditsOfLines(lines: Iterable<string>): number | null {
  let recordsNano = 0;
  let sawRecord = false;
  let checkpointNano = 0;
  let sawCheckpoint = false;
  let shutdown: number | null = null;
  let premiumFallback: number | null = null;
  for (const line of lines) {
    if (line.includes('"type":"session.usage_record"')) {
      try {
        const event = JSON.parse(line) as { data?: { usage?: { copilotUsage?: { totalNanoAiu?: unknown } } } };
        const nano = finiteNano(event.data?.usage?.copilotUsage?.totalNanoAiu);
        if (nano !== null) {
          recordsNano += nano;
          sawRecord = true;
        }
      } catch {
        // a half-written last line while the CLI is still running
      }
    } else if (line.includes('"type":"session.usage_checkpoint"')) {
      // It starts with the running total; the rest of the line is large and not needed.
      const match = /"totalNanoAiu":(\d+)/.exec(line.slice(0, 300));
      const nano = match ? finiteNano(match[1]) : null;
      if (nano !== null) {
        checkpointNano = Math.max(checkpointNano, nano);
        sawCheckpoint = true;
      }
    } else if (line.includes('"type":"session.shutdown"')) {
      try {
        const event = JSON.parse(line) as { data?: { accountingSnapshot?: Record<string, unknown>; totalPremiumRequests?: unknown } };
        const snap = event.data?.accountingSnapshot ?? (event.data as Record<string, unknown> | undefined) ?? {};
        const nano = finiteNano(snap.totalNanoAiu);
        // The last one wins, like the legacy tool: its total covers the session so far, resumes included
        if (nano !== null) shutdown = nano / NANO;
        else premiumFallback = finiteNano(snap.totalPremiumRequestCost ?? event.data?.totalPremiumRequests) ?? premiumFallback;
      } catch {
        // ignore a damaged line
      }
    }
  }
  const live = sawRecord || sawCheckpoint ? Math.max(recordsNano, checkpointNano) / NANO : null;
  if (live === null) return premiumFallback === null && shutdown === null ? null : round(shutdown ?? premiumFallback ?? 0);
  return round(Math.max(live, shutdown ?? 0));
}

/**
 * One model call as the CLI ran it. With `auto` the picker only ever says `auto`: these records are the one place
 * the CLI says which model it chose, at what reasoning effort and with what context window.
 */
export interface CopilotCall {
  model: string | null;
  effort: string | null;
  /** The prompt-token limit of that call, i.e. the context window it ran with. */
  contextWindow: number | null;
}

/** Every `session.usage_record` of an events.jsonl, in order (a half-written last line is skipped). */
export function callsOfLines(lines: Iterable<string>): CopilotCall[] {
  const calls: CopilotCall[] = [];
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
  for (const line of lines) {
    if (!line.includes('"type":"session.usage_record"')) continue;
    try {
      const usage = (JSON.parse(line) as { data?: { usage?: Record<string, unknown> } }).data?.usage ?? {};
      const window = Number(usage.maxPromptTokens);
      calls.push({
        model: text(usage.model),
        effort: text(usage.reasoningEffort),
        contextWindow: Number.isFinite(window) && window > 0 ? window : null,
      });
    } catch {
      // a half-written last line while the CLI is still running
    }
  }
  return calls;
}

/** What the log says about the prompt cache of the session's own conversation (sub-agents have their own). */
export interface CopilotCache {
  /** The prompt size of its first call: what a fresh conversation holds before any work. */
  base: number | null;
  /** When the cache of its latest call expires (ms). */
  expiresAt: number | null;
}

export function cacheOfLines(lines: Iterable<string>): CopilotCache {
  const cache: CopilotCache = { base: null, expiresAt: null };
  for (const line of lines) {
    if (!line.includes('"type":"session.usage_record"')) continue;
    try {
      const event = JSON.parse(line) as { agentId?: unknown; data?: { usage?: { inputTokens?: unknown; cacheExpiresAt?: unknown } } };
      if (event.agentId) continue;
      const input = Number(event.data?.usage?.inputTokens);
      if (cache.base === null && input > 0) cache.base = input;
      const expires = Date.parse(String(event.data?.usage?.cacheExpiresAt ?? ''));
      cache.expiresAt = Number.isFinite(expires) ? expires : null;
    } catch {
      // a half-written last line while the CLI is still running
    }
  }
  return cache;
}

interface SessionLog { credits: number | null; calls: CopilotCall[]; cache: CopilotCache }

const cache = new Map<string, { mtimeMs: number; size: number; log: SessionLog }>();

/** The parsed events.jsonl of a CLI session, cached on its size and time; null when there is none or it is unreadable. */
function readSessionLog(sessionId: string | undefined | null): SessionLog | null {
  if (!sessionId || !/^[\w-]{1,80}$/.test(sessionId)) return null;
  // The test double does not use the real Copilot home; never read the developer's.
  if (process.env.HOWLNESS_COPILOT_ACP_ENTRY) return null;
  const file = path.join(copilotHome(), 'session-state', sessionId, 'events.jsonl');
  try {
    const { mtimeMs, size } = fs.statSync(file);
    if (size > MAX_FILE_BYTES) return null;
    const hit = cache.get(file);
    if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit.log;
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const log = { credits: creditsOfLines(lines), calls: callsOfLines(lines), cache: cacheOfLines(lines) };
    cache.set(file, { mtimeMs, size, log });
    return log;
  } catch {
    return null;
  }
}

/**
 * The AI credits a CLI session has spent so far. Null when the session has no log yet (it has not run a prompt)
 * or the log cannot be read, so the caller keeps the figure it already had instead of writing a made-up zero.
 */
export function readSessionCredits(sessionId: string | undefined | null): number | null {
  return readSessionLog(sessionId)?.credits ?? null;
}

/** The model calls a CLI session has made so far; null when its log cannot be read. */
export function readSessionCalls(sessionId: string | undefined | null): CopilotCall[] | null {
  return readSessionLog(sessionId)?.calls ?? null;
}

/** The prompt cache of a CLI session; null when its log cannot be read. */
export function readSessionCache(sessionId: string | undefined | null): CopilotCache | null {
  return readSessionLog(sessionId)?.cache ?? null;
}

/** What a run of calls was served with: each distinct model and effort in order, and the last context window. */
export function servedBy(calls: CopilotCall[]): { models: string[]; efforts: string[]; contextWindow?: number } | null {
  const distinct = (values: Array<string | null>) => [...new Set(values.filter((value): value is string => !!value))];
  const models = distinct(calls.map((call) => call.model));
  if (!models.length) return null;
  const contextWindow = [...calls].reverse().find((call) => call.contextWindow)?.contextWindow;
  return { models, efforts: distinct(calls.map((call) => call.effort)), ...(contextWindow ? { contextWindow } : {}) };
}
