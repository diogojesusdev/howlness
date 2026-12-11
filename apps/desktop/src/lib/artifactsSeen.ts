import type { RepoArtifact } from '@howlness/protocol';

/**
 * Which artifacts (and which version of each, by etag) the user has looked at, per repo, so the Artifacts views can say
 * "something new here" without opening it. Kept in localStorage: a restart must not make everything look new again.
 */
export type Seen = Record<string, string>;

const PREFIX = 'howlness.repoArtifactsSeen.';

export function readSeen(scopeId: string): Seen {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFIX + scopeId) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const seen: Seen = {};
    for (const [id, etag] of Object.entries(parsed)) {
      if (typeof etag === 'string' && etag) seen[id] = etag;
    }
    return seen;
  } catch {
    return {};
  }
}

export function writeSeen(scopeId: string, seen: Seen): void {
  try {
    localStorage.setItem(PREFIX + scopeId, JSON.stringify(seen));
  } catch {
    // storage can be unavailable: the dot just comes back next time
  }
}

/** True when the user has not seen this artifact, or has not seen its latest version. The user's own edits count as seen. */
export const isUnseen = (artifact: RepoArtifact, seen: Seen): boolean =>
  artifact.lastEditor.by !== 'user' && seen[artifact.id] !== artifact.etag;

export const unseenCount = (artifacts: RepoArtifact[], seen: Seen): number => artifacts.filter((artifact) => isUnseen(artifact, seen)).length;

/** The seen map after the user opened `artifact`, without the artifacts that no longer exist. */
export function markSeen(seen: Seen, artifact: RepoArtifact, existing: RepoArtifact[]): Seen {
  const alive = new Set(existing.map((item) => item.id));
  const next: Seen = {};
  for (const [id, etag] of Object.entries(seen)) if (alive.has(id)) next[id] = etag;
  next[artifact.id] = artifact.etag;
  return next;
}
