/** Where a card click came from: one step back, shown only on the session that click opened. */
export interface SessionBack {
  /** The session the user was on before the card click. */
  id: string;
  /** That session's workspace, so going back can switch scopes when needed. */
  scopeId: string;
  /** The session the card click opened; the back control shows only while this one is open. */
  to: string;
}

export interface SessionPlace {
  id: string;
  scopeId: string;
}

/**
 * A session-card click from `from` to `target`. Clicking the card of the session already open is a no-op (any earlier
 * back target stays). With no current session there is nothing to go back to, so the record is cleared.
 */
export function withBack(prev: SessionBack | null, from: SessionPlace | null, target: SessionPlace): SessionBack | null {
  if (!from) return null;
  if (target.id === from.id) return prev ?? null;
  return { id: from.id, scopeId: from.scopeId, to: target.id };
}

/** The back record when `open` is the session the card click opened, else null (it is hidden everywhere else). */
export function visibleBack(back: SessionBack | null, open: SessionPlace | null): SessionBack | null {
  if (!back || !open) return null;
  return open.id === back.to ? back : null;
}
