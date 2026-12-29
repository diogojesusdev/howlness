import { describe, expect, it } from 'vitest';
import { FIRST_ROWS, hiddenRows, MORE_ROWS } from './threadWindow';

describe('hiddenRows', () => {
  it('starts every session with its newest rows, whatever the last one had drawn', () => {
    expect(hiddenRows(100, 'b', { sessionId: 'a', count: Infinity })).toBe(100 - FIRST_ROWS);
    expect(hiddenRows(FIRST_ROWS, 'b', { sessionId: 'a', count: 1 })).toBe(0);
  });

  it('counts down to none and stays there as the thread grows', () => {
    expect(hiddenRows(100, 'a', { sessionId: 'a', count: FIRST_ROWS + MORE_ROWS })).toBe(100 - FIRST_ROWS - MORE_ROWS);
    expect(hiddenRows(5000, 'a', { sessionId: 'a', count: Infinity })).toBe(0);
  });
});
