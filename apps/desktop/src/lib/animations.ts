/**
 * How the app's own micro-animations behave. Windows' "Animation effects" switch makes the browser report
 * `prefers-reduced-motion: reduce`, which quietly stops the running dot's pulse; the default here is `on`, so the pulse
 * shows anyway. `system` follows the OS, `off` stops every animation of ours. A window preference in localStorage, not
 * an engine setting: see `theme/base.css` and the marks it feeds.
 */

export type Animations = 'on' | 'system' | 'off';

/** The key the choice lives under in localStorage. */
export const ANIMATIONS_KEY = 'howlness.animations';

/** The default: the pulse and friends run, whatever the system prefers. */
export const ANIMATIONS_DEFAULT: Animations = 'on';

/** A stored value as a choice; anything unknown (a cleared key, an old value) reads as the default. */
export function parseAnimations(stored: string | null): Animations {
  return stored === 'on' || stored === 'system' || stored === 'off' ? stored : ANIMATIONS_DEFAULT;
}

/** The window's choice, read from localStorage. */
export function readAnimations(): Animations {
  try {
    return parseAnimations(localStorage.getItem(ANIMATIONS_KEY));
  } catch {
    return ANIMATIONS_DEFAULT;
  }
}

/** Puts the choice on `<html>`, where the stylesheet's rules read it. */
export function applyAnimations(value: Animations): void {
  document.documentElement.dataset.animations = value;
}

/** Remembers the choice and applies it at once. */
export function setAnimations(value: Animations): void {
  try {
    localStorage.setItem(ANIMATIONS_KEY, value);
  } catch {
    // Storage full or blocked: the window keeps the choice until it closes.
  }
  applyAnimations(value);
}

/** Boot: the stored choice before the first render, so a reduced-motion system does not flash the marks still. */
export function initAnimations(): void {
  applyAnimations(readAnimations());
}
