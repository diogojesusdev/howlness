/**
 * A change is known to howlness by its folder name, and the agent (or the user) can rename the folder: the Jira key
 * is shortened, a typo is fixed. The sessions of the change keep the old name, so they would no longer find it. A
 * Change Master is never deleted or archived (ADR-0023), even when its change vanishes. A rename shows as one change that
 * vanished and one that appeared; this pairs them so the sessions can follow.
 */

/**
 * The changes that vanished (they had a Change Master) and the new ones, paired as renames.
 *
 * `seen` says the new ones are really new: they were not there the last time the folder was read. Then one vanished and
 * one new change are one rename. Without that (the engine just started, so every change without work looks new) only a
 * name that extends the other (desk-201 and desk-201-show-who-booked) is clear enough, as it is when several
 * vanished or appeared together.
 */
export function pairRenames(gone: readonly string[], fresh: readonly string[], seen = false): Array<{ from: string; to: string }> {
  if (!gone.length || !fresh.length) return [];
  if (seen && gone.length === 1 && fresh.length === 1) return [{ from: gone[0]!, to: fresh[0]! }];
  const related = (a: string, b: string) => a.startsWith(`${b}-`) || b.startsWith(`${a}-`);
  const pairs: Array<{ from: string; to: string }> = [];
  for (const from of gone) {
    const to = fresh.filter((name) => related(from, name));
    if (to.length !== 1) continue;
    if (gone.filter((other) => related(other, to[0]!)).length !== 1) continue;
    pairs.push({ from, to: to[0]! });
  }
  return pairs;
}
