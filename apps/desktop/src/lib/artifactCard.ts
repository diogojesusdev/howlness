import type { DeletedArtifact, RepoArtifact } from '@howlness/protocol';
import type { IconName } from './icons';

/** The kind label and icon an artifact carries, the same ones its Artifacts list row shows. */
export const ARTIFACT_KINDS: Record<RepoArtifact['kind'], { icon: IconName; label: string }> = {
  markdown: { icon: 'file-text', label: 'Markdown' },
  text: { icon: 'file-code', label: 'Text' },
  html: { icon: 'globe', label: 'HTML canvas' },
  image: { icon: 'image', label: 'Image' },
  file: { icon: 'file', label: 'File' },
};

export type ArtifactCardFacts =
  | { state: 'loading' }
  | { state: 'missing' }
  | { state: 'deleted'; title: string; deletedAt: string }
  | { state: 'found'; artifact: RepoArtifact; icon: IconName; kind: string; summary: string | null; publisher: string };

/**
 * What the hover card of an artifact reference says from the workspace's artifact list: the artifact itself (with its
 * kind icon, summary and publisher), a deleted record with its date, "not in this workspace" once the list is loaded,
 * or loading until it arrives.
 */
export function artifactCardFacts(
  id: string,
  list: { artifacts: readonly RepoArtifact[]; deleted: readonly DeletedArtifact[]; loaded: boolean; loading?: boolean },
): ArtifactCardFacts {
  if (!id) return { state: 'missing' };
  const found = list.artifacts.find((item) => item.id === id);
  if (found) {
    const kind = ARTIFACT_KINDS[found.kind];
    const session = found.sessionTitle?.trim();
    return {
      state: 'found',
      artifact: found,
      icon: kind.icon,
      kind: kind.label,
      summary: found.summary?.trim() || null,
      publisher: session ? `published by ${session}` : 'workspace artifact',
    };
  }
  const gone = list.deleted.find((item) => item.id === id);
  if (gone) return { state: 'deleted', title: gone.title, deletedAt: gone.deletedAt };
  return !list.loaded || list.loading ? { state: 'loading' } : { state: 'missing' };
}
