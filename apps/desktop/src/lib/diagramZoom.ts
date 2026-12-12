/**
 * The arithmetic of the diagram viewer. A view places the diagram in the stage with
 * `translate(x, y) scale(scale)` around the stage's top-left corner, so a diagram pixel maps to
 * `x + scale * pixel`. Kept out of the component (and pure) so zooming at the pointer, clamping and
 * fitting can be tested without a browser.
 */
export interface DiagramView {
  scale: number;
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** A diagram can be shrunk to a tenth and blown up to eight times before it stops being useful. */
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 8;

/** Fitting a small diagram fills the stage, but only this far: a two-node flow should not become wallpaper. */
export const MAX_FIT = 3;

/** Scale 1, untranslated: the diagram at its own pixel size, in the stage's top-left corner. */
export const FITTED: DiagramView = { scale: 1, x: 0, y: 0 };

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/**
 * Zoom by `factor`, keeping the diagram point under (anchorX, anchorY) exactly where it is, so a
 * wheel zoom grows away from the pointer instead of from the corner.
 */
export function zoomAt(view: DiagramView, factor: number, anchorX: number, anchorY: number): DiagramView {
  const scale = clampScale(view.scale * factor);
  if (scale === view.scale) return view;
  const applied = scale / view.scale;
  return {
    scale,
    x: anchorX - applied * (anchorX - view.x),
    y: anchorY - applied * (anchorY - view.y),
  };
}

/** The view that shows the whole diagram inside the stage, centred, with `padding` px around it. */
export function fitView(diagram: Size, stage: Size, padding = 28): DiagramView {
  if (!(diagram.width > 0) || !(diagram.height > 0) || !(stage.width > 0) || !(stage.height > 0)) return FITTED;
  const scale = clampScale(Math.min(
    MAX_FIT,
    (stage.width - padding * 2) / diagram.width,
    (stage.height - padding * 2) / diagram.height,
  ));
  return {
    scale,
    x: (stage.width - diagram.width * scale) / 2,
    y: (stage.height - diagram.height * scale) / 2,
  };
}

/**
 * The diagram's own size: mermaid writes the drawing's bounds into the SVG's `viewBox`, which is
 * also the natural size the viewer lays the diagram out at before it is zoomed.
 */
export function svgSize(svg: string): Size | null {
  const match = /viewBox="([-\d.]+)\s+([-\d.]+)\s+([\d.]+)\s+([\d.]+)"/.exec(svg);
  if (!match) return null;
  const width = Number(match[3]);
  const height = Number(match[4]);
  return width > 0 && height > 0 ? { width, height } : null;
}
