/**
 * The prompts queued for a running turn, and the order they run in. The engine owns that order (it sends them top to
 * bottom), so a drag only says which slot the item lands in; the store posts the whole id list to `/queue/order`.
 */

/** Where the pointer says a dragged prompt lands: on the upper or lower half of a row, or under the last row. */
export type QueueDrop = { over: string; side: 'before' | 'after' } | { end: true };

/** The slot a drop asks for, read in the list that results from it (0 is the next prompt to run). */
export function dropPosition(ids: readonly string[], id: string, drop: QueueDrop): number {
  const rest = ids.filter((other) => other !== id);
  if ('end' in drop) return rest.length;
  const at = rest.indexOf(drop.over);
  if (at < 0) return rest.length;
  return at + (drop.side === 'after' ? 1 : 0);
}

/** The id list after moving `id` to `position` (clamped); the same order when it is already there. */
export function movedInQueue(ids: readonly string[], id: string, position: number): string[] {
  const from = ids.indexOf(id);
  const to = Math.max(0, Math.min(position, ids.length - 1));
  if (from < 0 || to === from) return [...ids];
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}
