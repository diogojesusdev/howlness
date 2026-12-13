/**
 * The row a sent prompt is drawn under before the engine confirms it, and how it survives a payload replace.
 *
 * `store.sendMessage` draws the prompt at once with an optimistic id, and the engine's own row (`message.user`,
 * echoing the page's `clientId`) takes its place. The keyed thread and queue lists key by `clientId ?? id`, so that
 * replacement patches the existing DOM node instead of recreating it: recreating the newest row removes it for a
 * frame, the scroller clamps up to the shorter thread, and the follow flag can read that as the reader scrolling
 * back into the history (the "it jumped after I sent" report).
 */

/** The id a pending prompt is drawn under: the `opt_` prefix keeps it apart from every id the engine generates. */
export function optimisticRowId(clientId: string): string {
  return `opt_${clientId}`;
}

/** The clientId behind an optimistic row id, or null for a row the engine wrote. */
export function pendingClientId(row: { id: string }): string | null {
  return row.id.startsWith('opt_') ? row.id.slice('opt_'.length) : null;
}

/**
 * A payload's rows plus the prompts this page drew that the payload does not have yet: a refresh (a run ending, a
 * reconnect, a state change) must never make a just-sent prompt vanish and the thread shrink under the reader. Once
 * the payload carries the row, or its `clientId`, the drawn one is dropped.
 */
export function keepPending<T extends { id: string; clientId?: string | null }>(payload: readonly T[], drawn: readonly T[]): T[] {
  const present = new Set(payload.map((row) => row.id));
  const confirmed = new Set(payload.map((row) => row.clientId).filter((value): value is string => !!value));
  const kept = drawn.filter((row) => !present.has(row.id) && !(row.clientId && confirmed.has(row.clientId)));
  return kept.length ? [...payload, ...kept] : [...payload];
}
