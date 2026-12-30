import fs from 'node:fs';
import type { BackendId, ReviewCost, SpendByBackend } from '@howlness/protocol';
import { paths } from './paths.js';
import { writeJson } from './store.js';

interface SpendTotals {
  usd: number;
  credits: number;
}

/** On disk the all-backend totals stay first, so an engine that predates per-backend totals still reads the file. */
interface StoredDailySpend {
  day: string;
  usd: number;
  credits: number;
  byBackend?: Partial<Record<BackendId, SpendTotals>>;
}

const BACKENDS: readonly BackendId[] = ['openrouter', 'deepseek', 'copilot'];
const ZERO: SpendTotals = { usd: 0, credits: 0 };

interface DailySpendState {
  day: string;
  byBackend: Partial<Record<BackendId, SpendTotals>>;
  /** A same-day total from a file written before per-backend tracking: its backend is unknown until adopted. */
  untagged: SpendTotals;
}

function emptyState(): DailySpendState {
  return { day: '', byBackend: {}, untagged: { usd: 0, credits: 0 } };
}

function dayOf(date: Date): string {
  if (!Number.isFinite(date.getTime())) throw new RangeError('Daily spend date must be valid');
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function validAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function validTotals(value: unknown): value is SpendTotals {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return validAmount(record.usd) && validAmount(record.credits);
}

function readDailySpend(file: string): DailySpendState {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState();
    throw error;
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Could not parse daily spend file ${file}`, { cause: error });
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid daily spend file ${file}`);
  const record = value as Record<string, unknown>;
  if (
    typeof record.day !== 'string'
    || (record.day !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(record.day))
    || !validAmount(record.usd)
    || !validAmount(record.credits)
  ) {
    throw new Error(`Invalid daily spend file ${file}`);
  }
  if (record.byBackend === undefined) {
    return { day: record.day, byBackend: {}, untagged: { usd: record.usd, credits: record.credits } };
  }
  const stored = record.byBackend;
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new Error(`Invalid daily spend file ${file}`);
  const byBackend: Partial<Record<BackendId, SpendTotals>> = {};
  for (const backend of BACKENDS) {
    const entry = (stored as Record<string, unknown>)[backend];
    if (entry === undefined) continue;
    if (!validTotals(entry)) throw new Error(`Invalid daily spend file ${file}`);
    byBackend[backend] = { usd: entry.usd, credits: entry.credits };
  }
  return { day: record.day, byBackend, untagged: { usd: 0, credits: 0 } };
}

function sumByBackend(state: DailySpendState): SpendTotals {
  let usd = state.untagged.usd;
  let credits = state.untagged.credits;
  for (const backend of BACKENDS) {
    const entry = state.byBackend[backend];
    if (!entry) continue;
    usd += entry.usd;
    credits += entry.credits;
  }
  return { usd, credits };
}

function asSpend(totals: SpendTotals): ReviewCost {
  return { usd: totals.usd, ...(totals.credits > 0 ? { credits: totals.credits } : {}) };
}

function storedForm(state: DailySpendState): StoredDailySpend {
  const totals = sumByBackend(state);
  return { day: state.day, usd: totals.usd, credits: totals.credits, byBackend: state.byBackend };
}

/**
 * One local day's spend, kept outside session records so deletes and history clears do not remove it. Each
 * addition names the backend that reported it, so the top bar can show the active backend's own figure.
 */
export class DailySpendLedger {
  #file: string;
  #state: DailySpendState;

  constructor(file = paths.dailySpend()) {
    this.#file = file;
    this.#state = readDailySpend(file);
  }

  today(at = new Date()): ReviewCost {
    return this.#state.day === dayOf(at) ? asSpend(sumByBackend(this.#state)) : { usd: 0 };
  }

  todayByBackend(at = new Date()): SpendByBackend {
    if (this.#state.day !== dayOf(at)) return {};
    const byBackend: SpendByBackend = {};
    for (const backend of BACKENDS) {
      const entry = this.#state.byBackend[backend];
      if (!entry || (entry.usd === 0 && entry.credits === 0)) continue;
      byBackend[backend] = asSpend(entry);
    }
    return byBackend;
  }

  add(spend: ReviewCost, backend: BackendId, at = new Date()): ReviewCost {
    if (!BACKENDS.includes(backend)) throw new RangeError('Daily spend backend must be a known backend');
    const usd = spend.usd;
    const credits = spend.credits ?? 0;
    if (!Number.isFinite(usd) || !Number.isFinite(credits) || usd < 0 || credits < 0) {
      throw new RangeError('Daily spend amounts must be finite and nonnegative');
    }
    if (usd === 0 && credits === 0) return this.today(at);

    const day = dayOf(at);
    const current = this.#state.day === day ? this.#state : { day, byBackend: {}, untagged: ZERO };
    const entry = current.byBackend[backend] ?? ZERO;
    const next: DailySpendState = {
      day,
      untagged: current.untagged,
      byBackend: { ...current.byBackend, [backend]: { usd: entry.usd + usd, credits: entry.credits + credits } },
    };
    writeJson(this.#file, storedForm(next));
    this.#state = next;
    return asSpend(sumByBackend(next));
  }

  /**
   * Gives today's same-day total from a file written before per-backend tracking to the backend active now, so that
   * spend stays visible after the upgrade. Returns whether anything was adopted; calling it again is a no-op.
   */
  adoptLegacy(backend: BackendId, at = new Date()): boolean {
    if (!BACKENDS.includes(backend)) throw new RangeError('Daily spend backend must be a known backend');
    const current = this.#state;
    if (current.day !== dayOf(at) || (current.untagged.usd === 0 && current.untagged.credits === 0)) return false;
    const entry = current.byBackend[backend] ?? ZERO;
    const next: DailySpendState = {
      day: current.day,
      untagged: { usd: 0, credits: 0 },
      byBackend: {
        ...current.byBackend,
        [backend]: { usd: entry.usd + current.untagged.usd, credits: entry.credits + current.untagged.credits },
      },
    };
    writeJson(this.#file, storedForm(next));
    this.#state = next;
    return true;
  }
}
