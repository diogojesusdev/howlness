/**
 * The pure part of the rail's multi-select: what a click on a row does to the ticked ones. It works like a file
 * explorer: Ctrl (Cmd on macOS) toggles a row, Shift takes the range from the last row clicked (the anchor) to this
 * one, in the order the rows are on screen, and Ctrl+Shift adds that range to what is already ticked. With no row
 * clicked yet, the anchor is the session that is open.
 */

export interface PickState {
  selected: readonly string[];
  /** The row the next Shift+click measures from: the last one clicked. */
  anchor: string | null;
}

export interface PickKeys {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

/** Whether a click carries a selection key: on a row outside select mode it ticks instead of opening. */
export function isPickClick(keys: PickKeys | undefined): boolean {
  return !!keys && (!!keys.shiftKey || !!keys.ctrlKey || !!keys.metaKey);
}

const union = (selected: readonly string[], added: readonly string[]): string[] => [...selected, ...added.filter((id) => !selected.includes(id))];

/**
 * `order` is every row on screen that can be ticked, top to bottom (rows of a folded group are not in it). A plain
 * click toggles the row, as the tick always did. With Shift and no anchor yet (select mode off, or just started), the
 * open session is the anchor, so the range runs from the row the user is looking at. Shift with no usable anchor (the
 * row is off screen, or nothing is open) ticks only this row and makes it the anchor.
 */
export function pickRow(state: PickState, id: string, order: readonly string[], keys: PickKeys = {}, open: string | null = null): PickState {
  const toggle = !!keys.ctrlKey || !!keys.metaKey;
  const anchor = state.anchor ?? open;
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(id);
  if (keys.shiftKey) {
    if (from >= 0 && to >= 0) {
      const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
      return { selected: toggle ? union(state.selected, range) : range, anchor };
    }
    return { selected: toggle ? union(state.selected, [id]) : [id], anchor: id };
  }
  const selected = state.selected.includes(id) ? state.selected.filter((entry) => entry !== id) : [...state.selected, id];
  return { selected, anchor: id };
}

/** Ctrl+A: every row on screen, keeping what is ticked out of sight and the anchor where it was. */
export function pickAll(state: PickState, order: readonly string[]): PickState {
  return { selected: union(state.selected, order), anchor: state.anchor };
}
