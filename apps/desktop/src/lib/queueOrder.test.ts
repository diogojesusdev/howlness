import { describe, expect, it } from 'vitest';
import { dropPosition, movedInQueue } from './queueOrder';

const queue = ['a', 'b', 'c', 'd', 'e'];

describe('dropPosition', () => {
  it('lands above or below the row under the pointer', () => {
    // Dragged from the top onto the middle: the slot is read in the list that results from the drop.
    expect(dropPosition(queue, 'a', { over: 'c', side: 'before' })).toBe(1);
    expect(dropPosition(queue, 'a', { over: 'c', side: 'after' })).toBe(2);
    expect(movedInQueue(queue, 'a', dropPosition(queue, 'a', { over: 'c', side: 'after' }))).toEqual(['b', 'c', 'a', 'd', 'e']);
  });

  it('lands where it is when the halves around it are what it already has', () => {
    expect(movedInQueue(queue, 'b', dropPosition(queue, 'b', { over: 'a', side: 'after' }))).toEqual(queue);
    expect(movedInQueue(queue, 'b', dropPosition(queue, 'b', { over: 'c', side: 'before' }))).toEqual(queue);
  });

  it('moves an item up from the bottom', () => {
    expect(movedInQueue(queue, 'e', dropPosition(queue, 'e', { over: 'a', side: 'before' }))).toEqual(['e', 'a', 'b', 'c', 'd']);
    expect(movedInQueue(queue, 'e', dropPosition(queue, 'e', { over: 'b', side: 'after' }))).toEqual(['a', 'b', 'e', 'c', 'd']);
  });

  it('appends when dropped under the last row', () => {
    expect(movedInQueue(queue, 'a', dropPosition(queue, 'a', { end: true }))).toEqual(['b', 'c', 'd', 'e', 'a']);
    expect(dropPosition(queue, 'c', { end: true })).toBe(4);
  });

  it('ignores a row that is no longer queued', () => {
    expect(movedInQueue(queue, 'a', dropPosition(queue, 'a', { over: 'gone', side: 'before' }))).toEqual(['b', 'c', 'd', 'e', 'a']);
  });
});

describe('movedInQueue', () => {
  it('clamps a position outside the list and leaves an unknown id alone', () => {
    expect(movedInQueue(queue, 'a', 99)).toEqual(['b', 'c', 'd', 'e', 'a']);
    expect(movedInQueue(queue, 'a', -1)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(movedInQueue(queue, 'gone', 2)).toEqual(queue);
  });

  it('keeps the list it was given untouched', () => {
    const original = [...queue];
    movedInQueue(queue, 'a', 3);
    expect(queue).toEqual(original);
  });
});
