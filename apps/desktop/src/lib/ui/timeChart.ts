/** The next span of a TimeChart for an arrow key: one bar over, or one more bar with Shift. */
export function moveBars(bars: readonly [number, number] | null, by: 1 | -1, extend: boolean, count: number): readonly [number, number] {
  const clamp = (value: number) => Math.max(0, Math.min(count - 1, value));
  if (!bars) return by > 0 ? [0, 0] : [count - 1, count - 1];
  if (extend) return by < 0 ? [clamp(bars[0] - 1), bars[1]] : [bars[0], clamp(bars[1] + 1)];
  const at = clamp((by < 0 ? bars[0] : bars[1]) + by);
  return [at, at];
}
