/**
 * The app's own micro-animations always run: there is no setting, and the OS "Animation effects" switch (which the
 * browser reports as `prefers-reduced-motion: reduce`) is deliberately ignored for them — Windows' default otherwise
 * stills the running dot's pulse. What is left here are the two guards that are not a preference: the load limit on
 * the rail's pulses, and the window's visibility pause (see `main.ts` and `theme/base.css`).
 */

/**
 * Above this many working sessions the rail's state marks stop pulsing (they stay green, and the chat's own working
 * chip still breathes). Every pulsing mark is its own animation the page restyles each frame: with eight sessions
 * streaming that was 40 % of the main thread's busy time in a headless Chromium (2.5 s of every 10 s against 1.4 s
 * without the pulses), and it grows with the number of marks, not with what they show.
 */
export const PULSE_LIMIT = 4;

export type PulseLoad = 'on' | 'limited';

export const pulseLoad = (running: number): PulseLoad => (running > PULSE_LIMIT ? 'limited' : 'on');

/** Puts the load on <html>, where the stylesheet's rule reads it; a no-op when it did not change. */
export function applyPulseLoad(running: number): void {
  const value = pulseLoad(running);
  if (document.documentElement.dataset.pulse !== value) document.documentElement.dataset.pulse = value;
}
