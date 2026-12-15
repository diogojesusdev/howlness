import type { RepoArtifact } from '@howlness/protocol';

/**
 * What the side panel's Artifacts tab lists: the artifacts this session published, newest first, plus the one artifact
 * of another session the user opened in this panel (a link in the chat or a session's artifact), which goes on top.
 *
 * Kept out of the component because the panel needs the list before the body renders: the tab exists only when the
 * list has something in it. Empty while the loaded artifacts belong to another repo or folder, and with no session
 * open (a draft, nothing selected).
 */
/**
 * How many artifacts the workspace has, and 0 until its collection is the one loaded. The panel's Artifacts tab is there
 * for a workspace that has any artifact, not only for a session that published one: the artifacts of a deleted session
 * are still the user's, and the tab is the way to them from the chat.
 */
export function workspaceArtifactCount(scopeId: string, loadedScope: string | null, artifacts: RepoArtifact[]): number {
  if (!scopeId || loadedScope !== scopeId) return 0;
  return artifacts.length;
}

export function sessionArtifactList(input: {
  /** The workspace the panel belongs to. */
  scopeId: string;
  /** The session whose artifacts are shown; null for a draft or no selection. */
  sessionId: string | null;
  /** The scope the loaded artifacts belong to (`store.artifactsScope`). */
  loadedScope: string | null;
  /** Every artifact of the workspace (`store.repoArtifacts`). */
  artifacts: RepoArtifact[];
  /** An artifact of another session opened in this panel, or null. */
  pinnedId?: string | null;
}): RepoArtifact[] {
  const { scopeId, sessionId, loadedScope, artifacts, pinnedId = null } = input;
  if (!scopeId || !sessionId || loadedScope !== scopeId) return [];
  const own = artifacts.filter((artifact) => artifact.sessionId === sessionId);
  if (!pinnedId || own.some((artifact) => artifact.id === pinnedId)) return own;
  const pinned = artifacts.find((artifact) => artifact.id === pinnedId);
  return pinned ? [pinned, ...own] : own;
}
