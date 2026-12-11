import { describe, expect, it } from 'vitest';
import { autosizeHeight, type AutosizeLimits } from './autosize';

const limits: AutosizeLimits = { lineHeight: 20, chrome: 20, border: 2, minRows: 3, maxRows: 20, maxViewport: 0.4, viewportHeight: 2000 };

describe('autosizeHeight', () => {
  it('never goes below the minimum rows', () => {
    expect(autosizeHeight(25, limits)).toEqual({ height: 80, scroll: false });
  });
  it('grows with the content and shrinks again', () => {
    expect(autosizeHeight(8 * 20 + 18, limits).height).toBe(8 * 20 + 20);
    expect(autosizeHeight(4 * 20 + 18, limits).height).toBe(4 * 20 + 20);
  });
  it('stops at maxRows and then scrolls', () => {
    expect(autosizeHeight(100 * 20, limits)).toEqual({ height: 20 * 20 + 20, scroll: true });
  });
  it('is capped by 40% of a short viewport', () => {
    const out = autosizeHeight(100 * 20, { ...limits, viewportHeight: 500 });
    expect(out).toEqual({ height: 200, scroll: true });
  });
  it('a tiny viewport cannot go under the minimum', () => {
    expect(autosizeHeight(100 * 20, { ...limits, viewportHeight: 100 }).height).toBe(80);
  });
});
