/** What the store knows about a session being composed: nothing exists in the engine until its first prompt is sent. */
export interface DraftState {
  draft: { scopeId: string } | null;
  /** The OpenSpec change a button of that change opened the draft for. */
  draftChange: { change: string } | null;
  /** A stage's prompt waiting in the composer: the session it starts belongs to that change. */
  stageDraft: { scopeId: string; change: string } | null;
}

/** Where the rail draws the "New session" row of a draft: in a change's group, or (group null) at the top of the list. */
export interface DraftPlace {
  group: string | null;
}

/**
 * The place of the draft row inside one workspace of the rail, or null when the draft is not in that workspace.
 * A draft opened from a change belongs in that change's group; with no such group (or none opened from a change)
 * it sits at the top, so the row is always where the reader looks for the session being composed.
 */
export function draftPlace(state: DraftState, scopeId: string, groupKeys: readonly string[]): DraftPlace | null {
  if (!state.draft || state.draft.scopeId !== scopeId) return null;
  const change = state.draftChange?.change ?? (state.stageDraft?.scopeId === scopeId ? state.stageDraft.change : null);
  return { group: change && groupKeys.includes(change) ? change : null };
}
