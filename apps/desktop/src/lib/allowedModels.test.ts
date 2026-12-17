import { describe, expect, it } from 'vitest';
import { allowedSummary, allowsEverything, tickAllowed } from './allowedModels';

const catalogue = ['openrouter/a/one', 'openrouter/b/two', 'openrouter/c/three'];

describe('the allowed-models editor', () => {
  it('says how much of the catalogue is allowed, and "all" for the empty list', () => {
    expect(allowedSummary([], catalogue)).toBe('All 3 allowed');
    expect(allowedSummary([catalogue[0]!], catalogue)).toBe('1 of 3 allowed');
    // A list of models the catalogue no longer has still reports its own length.
    expect(allowedSummary(['openrouter/gone/x'], [])).toBe('1 of 1 allowed');
  });

  it('narrows an open backend to everything but the unticked model', () => {
    expect(tickAllowed([], catalogue, catalogue[1]!)).toEqual({ next: [catalogue[0]!, catalogue[2]!], refused: false });
    // Ticking again puts it back, and a full catalogue is stored as "all" again rather than as a long list.
    expect(tickAllowed([catalogue[0]!, catalogue[2]!], catalogue, catalogue[1]!)).toEqual({ next: [], refused: false });
  });

  it('adds and removes one model of a narrowed list', () => {
    expect(tickAllowed([catalogue[0]!], catalogue, catalogue[2]!)).toEqual({ next: [catalogue[0]!, catalogue[2]!], refused: false });
    expect(tickAllowed([catalogue[0]!, catalogue[2]!], catalogue, catalogue[0]!)).toEqual({ next: [catalogue[2]!], refused: false });
  });

  it('keeps the last allowed model instead of storing "all allowed" behind the user\u2019s back', () => {
    // An empty list means every model of the backend: unticking the last one would do the opposite of the click.
    expect(tickAllowed([catalogue[0]!], catalogue, catalogue[0]!)).toEqual({ next: [catalogue[0]!], refused: true });
    // The same holds for an open backend whose catalogue lists a single model.
    expect(tickAllowed([], [catalogue[0]!], catalogue[0]!)).toEqual({ next: [], refused: true });
  });

  it('knows when everything is ticked, and never claims it for an empty catalogue', () => {
    expect(allowsEverything(catalogue, catalogue)).toBe(true);
    expect(allowsEverything([catalogue[0]!], catalogue)).toBe(false);
    expect(allowsEverything([], [])).toBe(false);
  });
});
