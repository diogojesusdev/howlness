import type { SessionArtifact } from '@howlness/protocol';

/**
 * Which artifacts (and which revision of each) the user has looked at, per session, so the Artifacts tab can say "something
 * new here" without opening itself. Kept in localStorage: a restart must not make everything look new again.
 */
export type Seen = Record<string, number>;

const PREFIX = 'howlness.artifactsSeen.';

export function readSeen(sessionId: string): Seen {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFIX + sessionId) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const seen: Seen = {};
    for (const [id, revision] of Object.entries(parsed)) {
      if (typeof revision === 'number' && Number.isFinite(revision)) seen[id] = revision;
    }
    return seen;
  } catch {
    return {};
  }
}

export function writeSeen(sessionId: string, seen: Seen): void {
  try {
    localStorage.setItem(PREFIX + sessionId, JSON.stringify(seen));
  } catch {
    // storage can be unavailable: the dot just comes back next time
  }
}

/** True when the user has not seen this artifact, or has not seen its latest revision. */
export const isUnseen = (artifact: SessionArtifact, seen: Seen): boolean => (seen[artifact.id] ?? 0) < artifact.revision;

export const unseenCount = (artifacts: SessionArtifact[], seen: Seen): number => artifacts.filter((artifact) => isUnseen(artifact, seen)).length;

/** The seen map after the user opened `artifact`, without the artifacts that no longer exist. */
export function markSeen(seen: Seen, artifact: SessionArtifact, existing: SessionArtifact[]): Seen {
  const alive = new Set(existing.map((item) => item.id));
  const next: Seen = {};
  for (const [id, revision] of Object.entries(seen)) if (alive.has(id)) next[id] = revision;
  next[artifact.id] = Math.max(next[artifact.id] ?? 0, artifact.revision);
  return next;
}
