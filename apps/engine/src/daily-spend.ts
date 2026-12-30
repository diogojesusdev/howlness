import fs from 'node:fs';
import type { ReviewCost } from '@howlness/protocol';
import { paths } from './paths.js';
import { writeJson } from './store.js';

interface StoredDailySpend {
  day: string;
  usd: number;
  credits: number;
}

const EMPTY: StoredDailySpend = { day: '', usd: 0, credits: 0 };

function dayOf(date: Date): string {
  if (!Number.isFinite(date.getTime())) throw new RangeError('Daily spend date must be valid');
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function readDailySpend(file: string): StoredDailySpend {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...EMPTY };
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
    || typeof record.usd !== 'number'
    || !Number.isFinite(record.usd)
    || record.usd < 0
    || typeof record.credits !== 'number'
    || !Number.isFinite(record.credits)
    || record.credits < 0
  ) {
    throw new Error(`Invalid daily spend file ${file}`);
  }
  return { day: record.day, usd: record.usd, credits: record.credits };
}

function asSpend(record: StoredDailySpend): ReviewCost {
  return { usd: record.usd, ...(record.credits > 0 ? { credits: record.credits } : {}) };
}

/** One local-day total, kept outside session records so deletes and history clears do not remove its spend. */
export class DailySpendLedger {
  #file: string;
  #record: StoredDailySpend;

  constructor(file = paths.dailySpend()) {
    this.#file = file;
    this.#record = readDailySpend(file);
  }

  today(at = new Date()): ReviewCost {
    return this.#record.day === dayOf(at) ? asSpend(this.#record) : { usd: 0 };
  }

  add(spend: ReviewCost, at = new Date()): ReviewCost {
    const usd = spend.usd;
    const credits = spend.credits ?? 0;
    if (!Number.isFinite(usd) || !Number.isFinite(credits) || usd < 0 || credits < 0) {
      throw new RangeError('Daily spend amounts must be finite and nonnegative');
    }
    if (usd === 0 && credits === 0) return this.today(at);

    const day = dayOf(at);
    const current = this.#record.day === day ? this.#record : { day, usd: 0, credits: 0 };
    const next = {
      day,
      usd: current.usd + usd,
      credits: current.credits + credits,
    };
    writeJson(this.#file, next);
    this.#record = next;
    return asSpend(next);
  }
}
