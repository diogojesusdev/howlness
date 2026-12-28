import { describe, expect, it } from 'vitest';
import { isPickClick, pickAll, pickRow, type PickState } from './railSelection';

const order = ['a', 'b', 'c', 'd', 'e'];
const state = (selected: string[], anchor: string | null): PickState => ({ selected, anchor });

describe('rail selection', () => {
  it('a plain click toggles the row and moves the anchor to it', () => {
    expect(pickRow(state([], null), 'b', order)).toEqual(state(['b'], 'b'));
    expect(pickRow(state(['b', 'c'], 'c'), 'b', order)).toEqual(state(['c'], 'b'));
  });

  it('Ctrl or Cmd toggles one row without touching the others', () => {
    expect(pickRow(state(['a'], 'a'), 'c', order, { ctrlKey: true })).toEqual(state(['a', 'c'], 'c'));
    expect(pickRow(state(['a', 'c'], 'c'), 'a', order, { metaKey: true })).toEqual(state(['c'], 'a'));
  });

  it('Shift selects the range from the anchor, in either direction, and keeps the anchor', () => {
    expect(pickRow(state(['b'], 'b'), 'd', order, { shiftKey: true })).toEqual(state(['b', 'c', 'd'], 'b'));
    expect(pickRow(state(['d'], 'd'), 'b', order, { shiftKey: true })).toEqual(state(['b', 'c', 'd'], 'd'));
  });

  it('Shift replaces earlier ticks, Ctrl+Shift adds the range to them', () => {
    expect(pickRow(state(['a', 'd'], 'd'), 'e', order, { shiftKey: true })).toEqual(state(['d', 'e'], 'd'));
    expect(pickRow(state(['a', 'd'], 'd'), 'e', order, { shiftKey: true, ctrlKey: true })).toEqual(state(['a', 'd', 'e'], 'd'));
  });

  it('Shift with no anchor, or an anchor that is off screen, ticks just that row', () => {
    expect(pickRow(state([], null), 'c', order, { shiftKey: true })).toEqual(state(['c'], 'c'));
    expect(pickRow(state(['x'], 'x'), 'c', order, { shiftKey: true })).toEqual(state(['c'], 'c'));
  });

  it('a range only spans the rows on screen: a folded group in between is skipped', () => {
    expect(pickRow(state(['a'], 'a'), 'e', ['a', 'e'], { shiftKey: true })).toEqual(state(['a', 'e'], 'a'));
  });

  it('select all adds every visible row and keeps the anchor', () => {
    expect(pickAll(state(['x', 'b'], 'b'), order)).toEqual(state(['x', 'b', 'a', 'c', 'd', 'e'], 'b'));
  });

  it('only a click with Shift, Ctrl or Cmd is a pick click', () => {
    expect(isPickClick({})).toBe(false);
    expect(isPickClick(undefined)).toBe(false);
    expect(isPickClick({ metaKey: true })).toBe(true);
    expect(isPickClick({ shiftKey: true })).toBe(true);
  });
});
