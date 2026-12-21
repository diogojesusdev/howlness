import { describe, expect, it } from 'vitest';
import { displayedCheckOrder, mergedRowOf, moveCheckRow, queuedCheckRows, stageOrderOfRows, type MergedRow } from './checkOrder';

const MERGED: MergedRow = { name: 'Code Review', stages: ['Code quality', 'Code review'] };
const CUSTOM: MergedRow = { name: 'Code Review', stages: ['Code quality', 'Code review'] };

describe('mergedRowOf', () => {
  it('finds the row that stands for several stages, and none when every row is one stage', () => {
    expect(mergedRowOf([
      { name: 'E2E Validation' },
      { name: 'Code Review', stages: ['Code quality', 'Code review'] },
      { name: 'SonarQube' },
    ])).toEqual(MERGED);
    expect(mergedRowOf([{ name: 'E2E Validation' }, { name: 'SonarQube' }])).toBeNull();
  });
});

describe('displayedCheckOrder and stageOrderOfRows', () => {
  it('collapses the merged pair into one row where the first of its stages stands', () => {
    expect(displayedCheckOrder(['E2E Validation', 'Code review', 'Code quality', 'SonarQube'], MERGED))
      .toEqual(['E2E Validation', 'Code Review', 'SonarQube']);
    expect(displayedCheckOrder(['Code quality', 'E2E Validation', 'Code review', 'SonarQube'], MERGED))
      .toEqual(['Code Review', 'E2E Validation', 'SonarQube']);
    expect(displayedCheckOrder(['E2E Validation', 'SonarQube'], null)).toEqual(['E2E Validation', 'SonarQube']);
  });

  it('expands the merged row back into its stages, quality first, where the row sits', () => {
    expect(stageOrderOfRows(['SonarQube', 'Code Review', 'E2E Validation'], MERGED))
      .toEqual(['SonarQube', 'Code quality', 'Code review', 'E2E Validation']);
    expect(stageOrderOfRows(['SonarQube', 'E2E Validation'], null)).toEqual(['SonarQube', 'E2E Validation']);
  });

  it('round-trips a stage order through the rows and back', () => {
    for (const order of [
      ['Code quality', 'Code review', 'E2E Validation', 'SonarQube'],
      ['E2E Validation', 'SonarQube', 'Code quality', 'Code review'],
      ['E2E Validation', 'Code quality', 'Code review', 'SonarQube'],
    ]) {
      expect(stageOrderOfRows(displayedCheckOrder(order, MERGED), MERGED)).toEqual(order);
    }
  });
});

describe('moveCheckRow', () => {
  const order = ['E2E Validation', 'Code review', 'Code quality', 'SonarQube'];

  it('moves the merged row as one unit: both its stages change place together, nothing is lost', () => {
    // Up, past E2E Validation.
    expect(moveCheckRow(order, MERGED, 'Code Review', -1))
      .toEqual(['Code quality', 'Code review', 'E2E Validation', 'SonarQube']);
    // Down, past SonarQube.
    expect(moveCheckRow(order, MERGED, 'Code Review', 1))
      .toEqual(['E2E Validation', 'SonarQube', 'Code quality', 'Code review']);
    // Every stage of the order is still there, once.
    for (const moved of [moveCheckRow(order, MERGED, 'Code Review', -1)!, moveCheckRow(order, MERGED, 'Code Review', 1)!]) {
      expect([...moved].sort()).toEqual([...order].sort());
    }
  });

  it('moves a neighbour past the merged row, which stays one row with both stages', () => {
    expect(moveCheckRow(order, MERGED, 'SonarQube', -1))
      .toEqual(['E2E Validation', 'SonarQube', 'Code quality', 'Code review']);
    expect(moveCheckRow(order, MERGED, 'E2E Validation', 1))
      .toEqual(['Code quality', 'Code review', 'E2E Validation', 'SonarQube']);
  });

  it('resolves a moved order to the displayed rows the user expects', () => {
    const rowsAfter = (name: string, delta: number) => {
      const moved = moveCheckRow(order, MERGED, name, delta)!;
      return displayedCheckOrder(moved, MERGED);
    };
    expect(rowsAfter('Code Review', -1)).toEqual(['Code Review', 'E2E Validation', 'SonarQube']);
    expect(rowsAfter('Code Review', 1)).toEqual(['E2E Validation', 'SonarQube', 'Code Review']);
    expect(rowsAfter('SonarQube', -1)).toEqual(['E2E Validation', 'SonarQube', 'Code Review']);
    expect(rowsAfter('E2E Validation', 1)).toEqual(['Code Review', 'E2E Validation', 'SonarQube']);
  });

  it('keeps the ends of the list and a row with no neighbour still', () => {
    expect(moveCheckRow(order, MERGED, 'E2E Validation', -1)).toBeNull();
    expect(moveCheckRow(order, MERGED, 'SonarQube', 1)).toBeNull();
    expect(moveCheckRow(order, MERGED, 'Missing', 1)).toBeNull();
    // One row only: neither arrow moves it.
    expect(moveCheckRow(['Code quality', 'Code review'], MERGED, 'Code Review', -1)).toBeNull();
    expect(moveCheckRow(['Code quality', 'Code review'], MERGED, 'Code Review', 1)).toBeNull();
  });

  it('moves custom check stages like any other row when there is no merged row', () => {
    const plain = ['E2E Validation', 'SonarQube', 'Lint'];
    expect(moveCheckRow(plain, null, 'SonarQube', -1)).toEqual(['SonarQube', 'E2E Validation', 'Lint']);
    expect(moveCheckRow(plain, CUSTOM, 'Lint', -1)).toEqual(['E2E Validation', 'Lint', 'SonarQube']);
  });

  it('moves a custom check stage around the merged row', () => {
    const custom = ['E2E Validation', 'Code review', 'Code quality', 'SonarQube', 'Lint'];
    expect(moveCheckRow(custom, MERGED, 'Lint', -1))
      .toEqual(['E2E Validation', 'Code quality', 'Code review', 'Lint', 'SonarQube']);
    expect(moveCheckRow(custom, MERGED, 'Lint', -2))
      .toEqual(['E2E Validation', 'Lint', 'Code quality', 'Code review', 'SonarQube']);
  });
});

describe('queuedCheckRows', () => {
  it('counts the merged row once for its queued stages and leaves the other checks in order', () => {
    expect(queuedCheckRows(['Code quality', 'Code review', 'SonarQube'], MERGED)).toEqual(['Code Review', 'SonarQube']);
    expect(queuedCheckRows(['SonarQube', 'Code review'], MERGED)).toEqual(['SonarQube', 'Code Review']);
    expect(queuedCheckRows(['SonarQube', 'Lint'], null)).toEqual(['SonarQube', 'Lint']);
  });
});
