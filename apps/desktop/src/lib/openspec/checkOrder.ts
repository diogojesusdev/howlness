/**
 * The Checks strip draws one row per check, but the engine saves the order by stage name: the merged check
 * (`Code quality` + `Code review`) is one row standing for both stages (`MERGE_CHECK` in the engine, the row's
 * `CheckState.stages`), placed where the first of its stages sits in the stage order. These helpers translate
 * between the rows a user moves and the stage order the engine stores, so a move keeps every row on screen and the
 * saved order resolves to the same rows when it is read back.
 */

/** A row that stands for several stages, as the engine reports it on its `ChecksReport.checks`. */
export interface MergedRow {
  /** The row's name, the one the strip draws. */
  name: string;
  /** The stage names it runs, in order. */
  stages: string[];
}

/** The merged row of a report's rows (the one carrying `stages`), or null when there is none. */
export function mergedRowOf(checks: ReadonlyArray<{ name: string; stages?: string[] }>): MergedRow | null {
  const row = checks.find((check) => Array.isArray(check.stages) && check.stages.length > 1);
  return row ? { name: row.name, stages: [...row.stages!] } : null;
}

/** The displayed rows of a stage-name order: the merged row replaces its stages where the first of them stands. */
export function displayedCheckOrder(order: readonly string[], merged: MergedRow | null): string[] {
  // A row only stands for stages that are in the order; without them the order is drawn as it is.
  if (!merged || !merged.stages.every((name) => order.includes(name))) return [...order];
  const at = order.findIndex((name) => merged.stages.includes(name));
  const rows = order.filter((name) => !merged.stages.includes(name));
  rows.splice(at < 0 ? 0 : at, 0, merged.name);
  return rows;
}

/** The stage-name order the engine resolves `rows` to: the merged row expands to its stages, in their run order. */
export function stageOrderOfRows(rows: readonly string[], merged: MergedRow | null): string[] {
  return rows.flatMap((name) => (merged && name === merged.name ? [...merged.stages] : [name]));
}

/**
 * The stage-name order after moving displayed row `name` `delta` places (-1 up, 1 down), or null when it cannot
 * move (unknown row, or already at the end it is moving towards).
 */
export function moveCheckRow(order: readonly string[], merged: MergedRow | null, name: string, delta: number): string[] | null {
  const rows = displayedCheckOrder(order, merged);
  const from = rows.indexOf(name);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= rows.length) return null;
  rows.splice(to, 0, rows.splice(from, 1)[0]!);
  return stageOrderOfRows(rows, merged);
}

/** The displayed rows of the engine's `queued` stage names: a merged row's stages count as that one row. */
export function queuedCheckRows(queued: readonly string[], merged: MergedRow | null): string[] {
  const rows = queued.map((name) => (merged && merged.stages.includes(name) ? merged.name : name));
  return rows.filter((name, index) => rows.indexOf(name) === index);
}
