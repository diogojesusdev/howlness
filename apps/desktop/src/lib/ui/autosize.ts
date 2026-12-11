/** Height logic for `Textarea autosize`: the box fits its text between a minimum and a maximum, then scrolls. */
export interface AutosizeLimits {
  /** Line height in px. */
  lineHeight: number;
  /** Vertical padding plus borders in px. */
  chrome: number;
  /** Vertical borders in px (`scrollHeight` includes padding but not borders). */
  border: number;
  minRows: number;
  maxRows: number;
  /** Fraction of the viewport the box may take; the smaller of this and `maxRows` wins. */
  maxViewport: number;
  viewportHeight: number;
}

export interface AutosizeResult { height: number; scroll: boolean }

/** The outer (border-box) height for text whose `scrollHeight` is given, and whether it must scroll. */
export function autosizeHeight(scrollHeight: number, limits: AutosizeLimits): AutosizeResult {
  const min = Math.round(limits.lineHeight * limits.minRows + limits.chrome);
  const byRows = limits.lineHeight * limits.maxRows + limits.chrome;
  const byViewport = limits.viewportHeight * limits.maxViewport;
  // A tiny window cannot push the cap under the minimum.
  const max = Math.max(min, Math.round(Math.min(byRows, byViewport)));
  const wanted = Math.ceil(scrollHeight + limits.border);
  return { height: Math.min(Math.max(wanted, min), max), scroll: wanted > max };
}

/** Measures a textarea and sets its height; call after the value changed. */
export function fitTextarea(el: HTMLTextAreaElement, options: { minRows?: number; maxRows?: number; maxViewport?: number } = {}): void {
  const style = getComputedStyle(el);
  const px = (value: string) => Number.parseFloat(value) || 0;
  const fontSize = px(style.fontSize) || 13;
  const lineHeight = px(style.lineHeight) || fontSize * 1.5;
  const border = px(style.borderTopWidth) + px(style.borderBottomWidth);
  const chrome = px(style.paddingTop) + px(style.paddingBottom) + border;
  el.style.height = 'auto';
  const { height, scroll } = autosizeHeight(el.scrollHeight, {
    lineHeight, chrome, border,
    minRows: options.minRows ?? 3,
    maxRows: options.maxRows ?? 20,
    maxViewport: options.maxViewport ?? 0.4,
    viewportHeight: window.innerHeight,
  });
  el.style.height = `${height}px`;
  el.style.overflowY = scroll ? 'auto' : 'hidden';
}
