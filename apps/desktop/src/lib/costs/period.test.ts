import type { CostCell, CostRow } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { moveBars } from '../ui/timeChart';
import { toolText } from './parts';
import { axisText, periodText, rangeText, readDates, rowsIn, spanOf, total, type Period } from './period';

const at = (year: number, month: number, day: number, hour = 0, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime();
const NOW = at(2026, 12, 30, 20, 40);
const period = (over: Partial<Period>): Period => ({ preset: 'month', back: 0, custom: null, ...over });

describe('the span of a period', () => {
  it('ends with the bar that is running now', () => {
    expect(spanOf(period({ preset: 'day' }), NOW)).toEqual({ from: at(2026, 12, 29, 21), to: at(2026, 12, 30, 21), bucket: 'hour' });
    expect(spanOf(period({ preset: 'week' }), NOW)).toEqual({ from: at(2026, 12, 24), to: at(2026, 12, 31), bucket: 'day' });
    expect(spanOf(period({ preset: 'month' }), NOW)).toEqual({ from: at(2026, 12, 1), to: at(2026, 12, 31), bucket: 'day' });
    expect(spanOf(period({ preset: 'year' }), NOW)).toEqual({ from: at(2026, 1, 1), to: at(2027, 1, 1), bucket: 'month' });
  });

  it('goes back by whole periods that touch', () => {
    const now = spanOf(period({ preset: 'week' }), NOW);
    const before = spanOf(period({ preset: 'week', back: 1 }), NOW);
    expect(before.to).toBe(now.from);
    expect(before.from).toBe(at(2026, 12, 17));
  });

  it('cuts an exact span finer the shorter it is', () => {
    expect(spanOf(period({ custom: [at(2026, 12, 20), at(2026, 12, 22)] }), NOW).bucket).toBe('hour');
    expect(spanOf(period({ custom: [at(2026, 12, 20), at(2026, 12, 23)] }), NOW).bucket).toBe('day');
    expect(spanOf(period({ custom: [at(2026, 8, 1), at(2026, 12, 1)] }), NOW).bucket).toBe('month');
  });
});

describe('dates in words', () => {
  it('says a span the short way', () => {
    expect(rangeText(at(2026, 12, 17), at(2026, 12, 25), NOW)).toBe('17 Dec to 24 Dec');
    expect(rangeText(at(2026, 12, 20), at(2026, 12, 21), NOW)).toBe('Sun 20 Dec');
    expect(rangeText(at(2026, 12, 30, 14), at(2026, 12, 30, 18), NOW)).toBe('30 Dec, 14:00 to 18:00');
    expect(rangeText(at(2026, 12, 29, 21), at(2026, 12, 30, 21), NOW)).toBe('29 Dec, 21:00 to 30 Dec, 21:00');
    expect(rangeText(at(2026, 1, 1), at(2027, 1, 1), NOW)).toBe('Jan 2026 to Dec 2026');
    expect(rangeText(at(2026, 11, 1), at(2026, 12, 1), NOW)).toBe('Nov 2026');
    expect(rangeText(at(2025, 12, 20), at(2026, 1, 3), NOW)).toBe('20 Dec 2025 to 2 Jan 2026');
  });

  it('names a preset only while it is the latest one', () => {
    const now = period({ preset: 'week' });
    expect(periodText(now, spanOf(now, NOW), NOW)).toBe('last 7 days');
    const back = period({ preset: 'week', back: 1 });
    expect(periodText(back, spanOf(back, NOW), NOW)).toBe('17 Dec to 23 Dec');
  });

  it('labels only some bars of a long axis', () => {
    expect(axisText(at(2026, 12, 1), 0, 30, 'day')).toBe('1 Dec');
    expect(axisText(at(2026, 12, 2), 1, 30, 'day')).toBe('');
    expect(axisText(at(2026, 12, 7), 6, 30, 'day')).toBe('7');
    expect(axisText(at(2026, 12, 25), 1, 7, 'day')).toBe('Fri 25');
    expect(axisText(at(2026, 5, 1), 4, 12, 'month')).toBe('May');
  });

  it('reads two date fields, both days included', () => {
    expect(readDates('2026-12-17', '2026-12-24')).toEqual([at(2026, 12, 17), at(2026, 12, 25)]);
    expect(readDates('2026-12-24', '2026-12-17')).toBe('From must be before To.');
    expect(readDates('', '2026-12-17')).toBe('Pick both dates.');
  });
});

const cell = (bar: number, cost: number, turns = 1): CostCell => ({ bar, cost, turns, calls: 2, context: 100, ms: 10, timed: 1, failed: 0, parts: [cost, 0, 0, 0, 0, 0, 0] });

describe('figures of a selection', () => {
  const rows: CostRow[] = [
    { id: 'a', name: 'A', cells: [cell(0, 5), cell(3, 1)] },
    { id: 'b', name: 'B', cells: [cell(3, 4)] },
  ];

  it('adds up only the picked bars', () => {
    expect(total(rows[0]!.cells, null)).toMatchObject({ cost: 6, turns: 2, calls: 4 });
    expect(total(rows[0]!.cells, [1, 3])).toMatchObject({ cost: 1, turns: 1 });
  });

  it('orders rows by what they cost in it and leaves out the others', () => {
    expect(rowsIn(rows, null).map((item) => item.row.id)).toEqual(['a', 'b']);
    expect(rowsIn(rows, [2, 3]).map((item) => item.row.id)).toEqual(['b', 'a']);
    expect(rowsIn(rows, [0, 1]).map((item) => item.row.id)).toEqual(['a']);
  });
});

it('moves a picked span with the arrow keys and stays inside the chart', () => {
  expect(moveBars(null, 1, false, 7)).toEqual([0, 0]);
  expect(moveBars(null, -1, false, 7)).toEqual([6, 6]);
  expect(moveBars([2, 4], 1, false, 7)).toEqual([5, 5]);
  expect(moveBars([2, 4], -1, false, 7)).toEqual([1, 1]);
  expect(moveBars([2, 4], 1, true, 7)).toEqual([2, 5]);
  expect(moveBars([0, 6], -1, true, 7)).toEqual([0, 6]);
});

it('names the two kinds of tools that filled the context most', () => {
  expect(toolText([58, 26, 6, 0, 0, 10, 0])).toBe('reading files (58%), shell (26%)');
  expect(toolText([0, 0, 0, 0, 0, 0, 0])).toBeNull();
});
