import { describe, expect, it } from 'vitest';
import { DEFAULT_GRAPH_CODE_DESIGN, GRAPH_CODE_DESIGNS, graphCodeDesignKey, graphCodeDesignOf } from './graphCodeDesign';

describe('Change graph code designs', () => {
  it('offers three named, numbered designs', () => {
    expect(GRAPH_CODE_DESIGNS.map((design) => design.id)).toEqual(['lanes', 'inspector', 'cards']);
    expect(GRAPH_CODE_DESIGNS.map((design) => design.index)).toEqual([1, 2, 3]);
    expect(GRAPH_CODE_DESIGNS.every((design) => design.label && design.summary)).toBe(true);
  });

  it('falls back to the first design for a missing or unknown saved value', () => {
    expect(graphCodeDesignOf(null)).toBe(DEFAULT_GRAPH_CODE_DESIGN);
    expect(graphCodeDesignOf('something-old')).toBe(DEFAULT_GRAPH_CODE_DESIGN);
    expect(graphCodeDesignOf('cards')).toBe('cards');
  });

  it('remembers a design for each workspace separately', () => {
    expect(graphCodeDesignKey('one')).not.toBe(graphCodeDesignKey('two'));
    expect(graphCodeDesignKey('one')).toContain('one');
  });
});
