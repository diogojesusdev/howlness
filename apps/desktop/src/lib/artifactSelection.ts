import type { RepoArtifact } from '@howlness/protocol';
import type { ConfirmRequest } from './ui/confirm.svelte';

/** The pure part of the Session artifacts panel's select mode: which ones are ticked, and what the question says. */

export function toggleSelected(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id];
}

/** A tick never outlives its artifact: what was deleted, by anyone, is no longer picked. Same array when nothing changed. */
export function keepListed(ids: readonly string[], list: readonly Pick<RepoArtifact, 'id'>[]): readonly string[] {
  const kept = ids.filter((id) => list.some((artifact) => artifact.id === id));
  return kept.length === ids.length ? ids : kept;
}

export function allSelected(ids: readonly string[], list: readonly Pick<RepoArtifact, 'id'>[]): boolean {
  return list.length > 0 && list.every((artifact) => ids.includes(artifact.id));
}

const noun = (count: number): string => `${count} artifact${count === 1 ? '' : 's'}`;

/**
 * The confirmation before artifacts are deleted: the count in the title, what is lost, and the verb on the button.
 * `all` is the Delete all button; the ticked ones are a selection. `sessionId` lets it say when some of the artifacts
 * belong to another session (one opened from a link sits on top of this session's own).
 */
export function deletePrompt(items: readonly RepoArtifact[], kind: 'selected' | 'all', sessionId: string | null): ConfirmRequest {
  const others = items.filter((artifact) => artifact.sessionId !== sessionId).length;
  const parts = [
    items.length === 1 ? 'It is removed from howlness and cannot be brought back.' : 'They are removed from howlness and cannot be brought back.',
    items.some((artifact) => artifact.sessionId && !artifact.orphan) ? 'Sessions that link to them will see that they were deleted.' : '',
    others > 0 ? `${others === 1 ? 'One was' : `${others} were`} published by another session.` : '',
  ].filter(Boolean);
  const title = items.length === 1
    ? `Delete “${items[0]!.title}”?`
    : kind === 'all' ? `Delete all ${noun(items.length)} of this session?` : `Delete ${noun(items.length)}?`;
  return { title, body: parts.join(' '), action: items.length === 1 ? 'Delete artifact' : `Delete ${noun(items.length)}`, tone: 'danger' };
}
