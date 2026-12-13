/**
 * The last thing each OpenSpec panel piece loaded, kept for the page's lifetime. A piece that re-runs its load (a
 * remount when a session starts, a reload after `openspec.changed`) draws what it had until the fresh copy arrives,
 * instead of dropping to a spinner and back: that blink was the panel "reloading" by itself.
 */
const seen = new Map<string, unknown>();

export function lastSeen<T>(key: string): T | null {
  return (seen.get(key) as T | undefined) ?? null;
}

export function remember<T>(key: string, value: T): T {
  seen.set(key, value);
  return value;
}
