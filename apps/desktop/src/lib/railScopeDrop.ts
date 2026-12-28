/**
 * Dragging a workspace row in the rail. The rail draws a multi-repo workspace's repos right under it in the group's own
 * `members` order, so a drop among them must reorder that list; the app's workspace list only orders the top-level rows.
 */

export type DropSide = 'before' | 'after';
export interface DropAt { id: string; side: DropSide }

interface RowScope { id: string; group?: string | null; members?: string[] }

export interface ScopeDrop {
  /** The row the drop line is drawn on. */
  line: DropAt;
  /** `null`: the order of all workspaces (`ids`); a group id: that group's `members`. */
  group: string | null;
  /** The new order for that list. */
  ids: string[];
  /** The drop would leave everything where it was: no request is needed. */
  unchanged: boolean;
}

/**
 * What dropping `moving` on the `side` half of the `over` row does, or null when nothing may be dropped there (the rail
 * then shows no line). `visible` is the rail's rows in order, so a line can be drawn under the last repo of a block.
 *
 * - A repo in a group moves only among the repos of that group.
 * - A workspace or a group moves among the top-level rows; dropping it on a repo of another group counts as dropping on
 *   that group's block: above the group row or below its last repo, never inside.
 */
export function scopeDrop(scopes: RowScope[], moving: string, over: DropAt, visible: string[] = scopes.map((scope) => scope.id)): ScopeDrop | null {
  const byId = new Map(scopes.map((scope) => [scope.id, scope]));
  const dragged = byId.get(moving);
  const target = byId.get(over.id);
  if (!dragged || !target || moving === over.id) return null;
  const groupOf = (scope: RowScope) => (scope.group && byId.has(scope.group) ? scope.group : null);
  const draggedGroup = groupOf(dragged);
  const targetGroup = groupOf(target);

  if (draggedGroup) {
    if (targetGroup !== draggedGroup) return null;
    const current = byId.get(draggedGroup)?.members ?? [];
    if (!current.includes(moving) || !current.includes(over.id)) return null;
    const ids = insertAt(current, moving, over);
    return { line: over, group: draggedGroup, ids, unchanged: same(ids, current) };
  }

  // A group cannot be dropped on one of its own repos.
  if (targetGroup === moving) return null;
  const at: DropAt = targetGroup
    ? { id: targetGroup, side: over.side }
    : over;
  const current = scopes.map((scope) => scope.id);
  const ids = insertAt(current, moving, at);
  // A line after a group with repos shown goes under its last visible repo: that is where the drop lands.
  const blockEnd = at.side === 'after' ? lastVisibleOfBlock(at.id, byId, visible) : at.id;
  return { line: { id: blockEnd, side: at.side }, group: null, ids, unchanged: same(ids, current) };
}

/** The order with `moving` taken out and put on the `at.side` of `at.id`. */
function insertAt(order: string[], moving: string, at: DropAt): string[] {
  const ids = order.filter((id) => id !== moving);
  const index = ids.indexOf(at.id);
  if (index < 0) return order;
  ids.splice(at.side === 'after' ? index + 1 : index, 0, moving);
  return ids;
}

function lastVisibleOfBlock(id: string, byId: Map<string, RowScope>, visible: string[]): string {
  const rows = visible.filter((rowId) => rowId === id || byId.get(rowId)?.group === id);
  return rows.length ? rows[rows.length - 1] : id;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((id, index) => id === b[index]);
