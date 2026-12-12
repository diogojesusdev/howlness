import { describe, expect, it } from 'vitest';
import { resolveOpen, withOpen, type FoldMap } from './foldState';

describe('fold state keyed by id', () => {
  it('uses the default until the reader chooses, and the choice wins over a changed default', () => {
    let map: FoldMap = {};
    expect(resolveOpen(map, 'tool-1', false)).toBe(false);
    map = withOpen(map, 'tool-1', true);
    expect(resolveOpen(map, 'tool-1', false)).toBe(true);
    expect(resolveOpen(map, 'tool-1', true)).toBe(true);
  });

  it('survives the entry being regrouped, since it does not depend on where it renders', () => {
    const map = withOpen({}, 'tool-7', true);
    // the same id, read from a different place in the tree after streaming regrouped the timeline
    expect(resolveOpen(map, 'tool-7', false)).toBe(true);
    expect(resolveOpen(map, 'tool-8', false)).toBe(false);
  });

  it('is a no-op when the value does not change', () => {
    const map = withOpen({}, 'a', true);
    expect(withOpen(map, 'a', true)).toBe(map);
  });
});
