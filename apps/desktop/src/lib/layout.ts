/**
 * Panel sizes the user dragged (the repos rail, the file/source/review splits,
 * the terminal height). One key per panel, kept in localStorage so the window
 * comes back the way it was left.
 */
const PREFIX = 'howlness.layout.';

export function readSize(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = Number(localStorage.getItem(PREFIX + key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) return Math.round(raw);
  } catch {
    // storage can be unavailable: fall back to the default
  }
  return fallback;
}

export function writeSize(key: string, value: number): void {
  try {
    localStorage.setItem(PREFIX + key, String(Math.round(value)));
  } catch {
    // storage can be unavailable: the panel still resizes for this session
  }
}
