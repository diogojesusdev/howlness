/**
 * The app's own micro-animations always run: there is no setting, and the OS "Animation effects" switch (which the
 * browser reports as `prefers-reduced-motion: reduce`) is deliberately ignored for them — Windows' default otherwise
 * stills the running dot's pulse. What is left here are the two guards that are not a preference: the load limit on
 * the rail's pulses, and the window's visibility pause (see `main.ts` and `theme/base.css`).
 */

/**
 * Above this many working sessions the rail's state marks switch to a quiet pulse: same breath and same green, at half
 * the frequency and without the ring, so the rail still reads as working while the number of animations and their
 * repaint rate fall. It is a degradation, not a kill switch — with animations always on, a still dot reads as broken.
 * The guard is cheap to keep: both keyframes animate only `opacity` and `transform`, which the compositor runs.
 */
export const PULSE_LIMIT = 8;

export type PulseLoad = 'on' | 'quiet';

export const pulseLoad = (running: number): PulseLoad => (running > PULSE_LIMIT ? 'quiet' : 'on');

/** Puts the load on <html>, where the stylesheet's rule reads it; a no-op when it did not change. */
export function applyPulseLoad(running: number): void {
  const value = pulseLoad(running);
  if (document.documentElement.dataset.pulse !== value) document.documentElement.dataset.pulse = value;
}
