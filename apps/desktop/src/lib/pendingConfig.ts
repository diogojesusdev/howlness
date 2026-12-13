import type { ConfigField } from '@howlness/protocol';

/**
 * The settings picked while a turn runs that are not in force yet: they apply from the next
 * prompt, or at once from the pill. Kept out of the components so the picker row and its
 * marks share one wording.
 *
 * Typed by `ConfigField`, not by the narrower `PendingConfigField`: every setting can wait, and
 * the engine records the field it actually changed (effort included), so the helpers must know
 * every one of them or a drifted picker would carry no mark at all.
 */

/** The fields that wait, each once, in the order they were picked. */
export function pendingFields(pending: ConfigField[] | undefined): ConfigField[] {
  return [...new Set(pending ?? [])];
}

/** "2 pending: preset, mode", or null when nothing is waiting. */
export function pendingConfigLabel(pending: ConfigField[] | undefined): string | null {
  const fields = pendingFields(pending);
  if (fields.length === 0) return null;
  return `${fields.length} pending: ${fields.join(', ')}`;
}

/** Whether one picker's field was picked during a running turn, so it waits for the next one. */
export function isPendingConfig(pending: ConfigField[] | undefined, field: ConfigField): boolean {
  return (pending ?? []).includes(field);
}

/** How many settings wait: the count the pill shows. */
export function pendingApplyCount(pending: ConfigField[] | undefined): number {
  return pendingFields(pending).length;
}

/**
 * The pill's tooltip: the fields that wait, and what pressing it does. Null when nothing
 * waits, so the pill can exist only while it has something to apply.
 */
export function pendingApplyTitle(pending: ConfigField[] | undefined): string | null {
  const label = pendingConfigLabel(pending);
  if (!label) return null;
  const one = pendingApplyCount(pending) === 1;
  return `${label} — stops the running turn, ${one ? 'applies it' : 'applies them'} and continues where it stopped`;
}

/**
 * The pill's accessible name, count included: the pill itself shows a clock, a number and a play
 * glyph, so what it does must not rest on colour and shape alone.
 */
export function pendingApplyAria(pending: ConfigField[] | undefined): string | null {
  const count = pendingApplyCount(pending);
  if (count === 0) return null;
  return `Apply ${count} pending setting${count === 1 ? '' : 's'} now`;
}
