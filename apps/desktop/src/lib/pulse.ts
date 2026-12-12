/**
 * A stable, small negative animation delay for a session's running pulse. Hashing the session id keeps the same
 * session on the same beat across a restart and keeps a rail of working sessions from blinking as one block.
 */
export function pulseDelay(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) % 997;
  const seconds = 0.1 + (hash % 14) / 10;
  return `-${seconds.toFixed(1)}s`;
}
