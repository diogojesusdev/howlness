import type { PendingConfigField } from '@howlness/protocol';

/**
 * The settings a running turn recorded but only applies from the next prompt (or from Apply
 * now). Kept out of the components so the picker row and its marks share one wording.
 */

/** "2 pending: preset, mode", or null when nothing is waiting. */
export function pendingConfigLabel(pending: PendingConfigField[] | undefined): string | null {
  const fields = [...new Set(pending ?? [])];
  if (fields.length === 0) return null;
  return `${fields.length} pending: ${fields.join(', ')}`;
}

/** Whether one picker's field was picked during a running turn, so it waits for the next one. */
export function isPendingConfig(pending: PendingConfigField[] | undefined, field: PendingConfigField): boolean {
  return (pending ?? []).includes(field);
}
