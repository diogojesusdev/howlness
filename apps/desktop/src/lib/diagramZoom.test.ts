import { describe, expect, it } from 'vitest';
import { clampScale, FITTED, fitView, MAX_FIT, MAX_SCALE, MIN_SCALE, svgSize, zoomAt } from './diagramZoom';

describe('zoomAt', () => {
  it('keeps the diagram point under the pointer where it is', () => {
    // Diagram pixel 90 (unscaled) sits at stage x 100 in this view; after doubling it must stay there.
    expect(zoomAt({ scale: 1, x: 10, y: 20 }, 2, 100, 100)).toEqual({ scale: 2, x: -80, y: -60 });
  });

  it('returns the same view when the scale is already clamped', () => {
    const view = { scale: MAX_SCALE, x: 5, y: 6 };
    expect(zoomAt(view, 4, 100, 100)).toBe(view);
    const smallest = { scale: MIN_SCALE, x: 0, y: 0 };
    expect(zoomAt(smallest, 0.5, 10, 10)).toBe(smallest);
  });

  it('round-trips a zoom in and out around the same point', () => {
    const start = { scale: 1.25, x: -40, y: 12 };
    const zoomed = zoomAt(start, 1.6, 300, 200);
    const back = zoomAt(zoomed, 1 / 1.6, 300, 200);
    expect(back.scale).toBeCloseTo(start.scale, 10);
    expect(back.x).toBeCloseTo(start.x, 10);
    expect(back.y).toBeCloseTo(start.y, 10);
  });
});

describe('clampScale', () => {
  it('holds the scale inside the range the viewer allows', () => {
    expect(clampScale(0)).toBe(MIN_SCALE);
    expect(clampScale(1.5)).toBe(1.5);
    expect(clampScale(1000)).toBe(MAX_SCALE);
  });
});

describe('fitView', () => {
  it('scales a wide diagram down to the stage and centres it', () => {
    expect(fitView({ width: 1000, height: 500 }, { width: 800, height: 600 }, 32))
      .toEqual({ scale: 0.736, x: 32, y: 116 });
  });

  it('blows a small diagram up to fill the stage, but only to MAX_FIT', () => {
    expect(fitView({ width: 100, height: 50 }, { width: 800, height: 600 }, 32)).toEqual({ scale: MAX_FIT, x: 250, y: 225 });
    // A one-line flowchart fills the width of a wide stage instead of staying tiny in the middle.
    expect(fitView({ width: 744, height: 64 }, { width: 1360, height: 740 }, 28).scale).toBeCloseTo(1304 / 744, 10);
  });

  it('falls back to the untranslated view when a size is missing', () => {
    expect(fitView({ width: 0, height: 0 }, { width: 800, height: 600 })).toBe(FITTED);
    expect(fitView({ width: 100, height: 50 }, { width: 0, height: 0 })).toBe(FITTED);
  });
});

describe('svgSize', () => {
  it('reads the bounds mermaid writes into the viewBox', () => {
    expect(svgSize('<svg id="d" width="100%" viewBox="0 0 240 232" style="max-width: 240px;">')).toEqual({ width: 240, height: 232 });
    expect(svgSize('<svg viewBox="-8 -8 120.5 80">')).toEqual({ width: 120.5, height: 80 });
  });

  it('has no size without a usable viewBox', () => {
    expect(svgSize('<svg id="d">')).toBeNull();
    expect(svgSize('<svg viewBox="0 0 0 80">')).toBeNull();
  });
});
