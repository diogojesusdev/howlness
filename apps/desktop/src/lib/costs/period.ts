import type { CostBucket, CostCell, CostRow } from '@howlness/protocol';
import { COST_PARTS } from '@howlness/protocol';

/** The time periods of the cost views: which span is shown, how it is cut into bars, and how it reads. Pure. */

export type Preset = 'day' | 'week' | 'month' | 'year';
export const PRESETS: readonly { value: Preset; label: string; title: string }[] = [
  { value: 'day', label: 'Day', title: 'The last 24 hours' },
  { value: 'week', label: 'Week', title: 'The last 7 days' },
  { value: 'month', label: 'Month', title: 'The last 30 days' },
  { value: 'year', label: 'Year', title: 'The last 12 months' },
];

export interface Period {
  preset: Preset;
  /** How many whole periods back from now. */
  back: number;
  /** An exact span picked by the user, in place of the preset. */
  custom: [number, number] | null;
}

export interface Span {
  from: number;
  to: number;
  bucket: CostBucket;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Finer bars than this are too many to read. */
const HOURS_UP_TO = 2 * DAY;
const DAYS_UP_TO = 62 * DAY;
const COUNT: Record<Preset, number> = { day: 24, week: 7, month: 30, year: 12 };
const BUCKET: Record<Preset, CostBucket> = { day: 'hour', week: 'day', month: 'day', year: 'month' };

/** `count` steps from `t` in local time, so a day is a day over a clock change too. */
export function step(t: number, count: number, bucket: CostBucket): number {
  if (bucket === 'hour') return t + count * HOUR;
  const date = new Date(t);
  if (bucket === 'day') date.setDate(date.getDate() + count);
  else date.setMonth(date.getMonth() + count);
  return date.getTime();
}

/** The end of the bar that is running now. */
function endOf(now: number, bucket: CostBucket): number {
  const date = new Date(now);
  if (bucket === 'hour') return new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()).getTime() + HOUR;
  if (bucket === 'day') return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
  return new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime();
}

export function spanOf(period: Period, now: number): Span {
  if (period.custom) {
    const [from, to] = period.custom;
    const length = to - from;
    // An hour of slack: a span over a clock change is an hour longer than its days.
    return { from, to, bucket: length <= HOURS_UP_TO + HOUR ? 'hour' : length <= DAYS_UP_TO + HOUR ? 'day' : 'month' };
  }
  const bucket = BUCKET[period.preset];
  const count = COUNT[period.preset];
  const to = step(endOf(now, bucket), -period.back * count, bucket);
  return { from: step(to, -count, bucket), to, bucket };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (value: number): string => String(value).padStart(2, '0');
const dayText = (date: Date): string => `${date.getDate()} ${MONTHS[date.getMonth()]}`;
const hourText = (date: Date): string => `${two(date.getHours())}:00`;
const midnight = (date: Date): boolean => date.getHours() === 0 && date.getMinutes() === 0;

/** "17 Dec to 24 Dec", "Sat 20 Dec", "30 Dec, 14:00 to 18:00", "Jan 2026 to Dec 2026". `to` is not part of the span. */
export function rangeText(from: number, to: number, now = Date.now()): string {
  const start = new Date(from);
  const end = new Date(to);
  const last = new Date(to - 1);
  if (!midnight(start) || !midnight(end)) {
    const sameDay = start.toDateString() === last.toDateString();
    return `${dayText(start)}, ${hourText(start)} to ${sameDay ? '' : `${dayText(end)}, `}${hourText(end)}`;
  }
  const thisYear = new Date(now).getFullYear();
  const wholeMonths = start.getDate() === 1 && end.getDate() === 1;
  if (wholeMonths) {
    const first = `${MONTHS[start.getMonth()]} ${start.getFullYear()}`;
    const final = `${MONTHS[last.getMonth()]} ${last.getFullYear()}`;
    return first === final ? first : `${first} to ${final}`;
  }
  const years = start.getFullYear() !== thisYear || last.getFullYear() !== thisYear;
  const text = (date: Date) => `${dayText(date)}${years ? ` ${date.getFullYear()}` : ''}`;
  if (start.toDateString() === last.toDateString()) return `${DAYS[start.getDay()]} ${text(start)}`;
  return `${text(start)} to ${text(last)}`;
}

/** What the total is for, in words: "last 30 days" now, the dates for anything else. */
export function periodText(period: Period, span: Span, now = Date.now()): string {
  if (period.custom || period.back > 0) return rangeText(span.from, span.to, now);
  return PRESETS.find((item) => item.value === period.preset)!.title.replace('The last', 'last');
}

/** The label under one bar, or '' for a bar between two labels. */
export function axisText(from: number, index: number, count: number, bucket: CostBucket): string {
  const every = bucket === 'hour' ? (count > 24 ? 6 : 3) : count > 45 ? 7 : count > 14 ? 3 : 1;
  if (index % every) return '';
  const date = new Date(from);
  if (bucket === 'hour') return two(date.getHours());
  if (bucket === 'month') return MONTHS[date.getMonth()]!;
  if (count <= 7) return `${DAYS[date.getDay()]} ${date.getDate()}`;
  return index === 0 || date.getDate() <= every ? dayText(date) : String(date.getDate());
}

/** `2026-12-30`, as a date field wants it. */
export const dateField = (t: number): string => {
  const date = new Date(t);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};

/** Two date fields as a span (both days included), or what is wrong with them. */
export function readDates(from: string, to: string): [number, number] | string {
  const parse = (value: string): number => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime() : NaN;
  };
  const start = parse(from);
  const end = parse(to);
  if (Number.isNaN(start) || Number.isNaN(end)) return 'Pick both dates.';
  if (start > end) return 'From must be before To.';
  return [start, step(end, 1, 'day')];
}

/** The first and last bar of a selection, both included. */
export type Bars = readonly [number, number];

export type Totals = Omit<CostCell, 'bar'>;
export function total(cells: readonly CostCell[], bars: Bars | null): Totals {
  const sum: Totals = { cost: 0, turns: 0, calls: 0, context: 0, ms: 0, timed: 0, failed: 0, parts: COST_PARTS.map(() => 0) };
  for (const cell of cells) {
    if (bars && (cell.bar < bars[0] || cell.bar > bars[1])) continue;
    for (const key of ['cost', 'turns', 'calls', 'context', 'ms', 'timed', 'failed'] as const) sum[key] += cell[key];
    cell.parts.forEach((value, index) => { sum.parts[index]! += value; });
  }
  return sum;
}

export interface Row {
  row: CostRow;
  sum: Totals;
}

/** The rows that spent anything in the selection, the most expensive first. */
export const rowsIn = (rows: readonly CostRow[], bars: Bars | null): Row[] => rows
  .map((row) => ({ row, sum: total(row.cells, bars) }))
  .filter((item) => item.sum.cost > 0 || item.sum.turns > 0)
  .sort((a, b) => b.sum.cost - a.sum.cost);

export const perTurn = (sum: Totals): number | null => (sum.turns ? sum.cost / sum.turns : null);
