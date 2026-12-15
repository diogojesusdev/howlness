import type { RepoArtifact } from '@howlness/protocol';

/**
 * An artifact a session asked to focus in the user's side panel, kept for that session until the user is looking at it.
 *
 * The engine says which artifact a publish wants shown (`artifacts` with `openArtifactId`). While the user is on that
 * session the panel opens at once; while they are on another session, another workspace or another tab nothing may move
 * on screen, so the request waits here for the session that made it, and is applied when that session becomes the active
 * one. One artifact per session — the last request wins — and it is used once.
 *
 * Kept in localStorage, the way the panel's own state and the seen marks are: a reload before the user comes back must
 * not lose the request. Anything unreadable is dropped, so a hand-edited or older value cannot break the panel.
 */
export type FocusRequests = Record<string, string>;

const PREFIX = 'howlness.artifactFocus.v1';

/** The key this machine keeps the waiting focus requests under. */
export const focusKey = (): string => PREFIX;

/** The session a focus request speaks for: the one that published the artifact, else the one that last edited it. */
export function focusOwner(artifact: Pick<RepoArtifact, 'sessionId' | 'lastEditor'>): string | null {
  const owner = artifact.sessionId ?? artifact.lastEditor?.sessionId ?? null;
  return owner ? String(owner) : null;
}

/** The requests with this session's put in place, replacing whatever it asked for before: the last one wins. */
export function recordFocus(requests: FocusRequests, sessionId: string, artifactId: string): FocusRequests {
  if (!sessionId || !artifactId) return requests;
  if (requests[sessionId] === artifactId) return requests;
  return { ...requests, [sessionId]: artifactId };
}

/** What this session asked to have focused, or null. */
export function focusRequest(requests: FocusRequests, sessionId: string | null): string | null {
  if (!sessionId) return null;
  return requests[sessionId] ?? null;
}

/** The requests without this session's: what a request that was just applied (or can never be) leaves behind. */
export function withoutFocus(requests: FocusRequests, sessionId: string): FocusRequests {
  if (!(sessionId in requests)) return requests;
  const next = { ...requests };
  delete next[sessionId];
  return next;
}

/** The requests without any of these sessions (deleted or archived ones). */
export function withoutFocusFor(requests: FocusRequests, sessionIds: Iterable<string>): FocusRequests {
  let next = requests;
  for (const id of sessionIds) next = withoutFocus(next, id);
  return next;
}

/** A stored value, without trusting it: only the string→string entries survive. */
export function parseFocusRequests(raw: string | null): FocusRequests {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const requests: FocusRequests = {};
    for (const [sessionId, artifactId] of Object.entries(parsed)) {
      if (sessionId && typeof artifactId === 'string' && artifactId) requests[sessionId] = artifactId;
    }
    return requests;
  } catch {
    return {};
  }
}

/** The focus requests this machine remembers, for sessions the user has not been back to yet. */
export function readFocusRequests(): FocusRequests {
  try {
    return parseFocusRequests(localStorage.getItem(focusKey()));
  } catch {
    return {};
  }
}

export function writeFocusRequests(requests: FocusRequests): void {
  try {
    if (Object.keys(requests).length === 0) localStorage.removeItem(focusKey());
    else localStorage.setItem(focusKey(), JSON.stringify(requests));
  } catch {
    // Storage can be unavailable (a locked profile): the request then only lives for this visit.
  }
}
