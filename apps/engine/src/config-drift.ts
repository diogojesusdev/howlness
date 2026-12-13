import type { ConfigChange, ConfigField } from '@howlness/protocol';

/**
 * What a setting is, as a comparable value: the engine records both sides of a change as text, and the text of the same
 * value is not always the same (an empty skills list is null on one side and "automatic" on the other, and the same
 * skills can come in another order).
 */
function canonical(field: ConfigField, value: string | null): string {
  if (field === 'skills') {
    if (!value || value === 'automatic') return '';
    return value.split(',').map((name) => name.trim()).filter(Boolean).sort().join(',');
  }
  return value ?? '';
}

/** Whether two recorded values of a setting are the same value. */
export function sameSetting(field: ConfigField, a: string | null, b: string | null): boolean {
  return canonical(field, a) === canonical(field, b);
}

/**
 * The settings a running turn still has to pick up, after one more pick: one entry per field, from the value in force
 * to the value picked last. Going back to the value in force is no change at all, so the field stops waiting.
 */
export function mergePending(pending: ConfigChange[], picked: ConfigChange[]): ConfigChange[] {
  let next = [...pending];
  for (const change of picked) {
    const first = next.find((item) => item.field === change.field);
    if (!first) {
      next.push(change);
    } else if (sameSetting(change.field, first.from, change.to)) {
      next = next.filter((item) => item.field !== change.field);
    } else {
      next = next.map((item) => (item === first ? { ...first, to: change.to } : item));
    }
  }
  return next;
}
