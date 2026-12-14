import { SvelteMap } from 'svelte/reactivity';

/**
 * "Clear visually": the chat hides everything up to a stamp and the session's history stays untouched. The stamp is kept
 * per session in this browser. It lives here, reactive, so the chat and the rail's lead cards agree on what is hidden.
 */
const keyOf = (id: string) => `howlness.cleared.${id}`;
const stamps = new SvelteMap<string, string | null>();

const stored = (id: string): string | null => {
  try {
    return localStorage.getItem(keyOf(id));
  } catch {
    return null;
  }
};

/** The stamp the session's view was cleared up to, or null when nothing is hidden. */
export function clearedAt(id: string | null | undefined): string | null {
  if (!id) return null;
  return stamps.has(id) ? stamps.get(id) ?? null : stored(id);
}

export function setClearedAt(id: string, stamp: string | null): void {
  try {
    if (stamp) localStorage.setItem(keyOf(id), stamp);
    else localStorage.removeItem(keyOf(id));
  } catch {
    // a browser that refuses storage still clears the view for this run
  }
  stamps.set(id, stamp);
}
