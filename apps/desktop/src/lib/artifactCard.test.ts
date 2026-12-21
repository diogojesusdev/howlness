import { describe, expect, it } from 'vitest';
import type { RepoArtifact } from '@howlness/protocol';
import { ARTIFACT_KINDS, artifactCardFacts } from './artifactCard';

const artifact = (overrides: Partial<RepoArtifact> = {}): RepoArtifact => ({
  id: 'art_1', scopeId: 'scope-1', title: 'Workspaces rail — 3 refined designs', summary: 'Three visual directions for the Workspaces rail.',
  kind: 'html', filename: 'workspaces-rail.html', mime: 'text/html', size: 120, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
  sessionId: 's1', sessionTitle: 'Rail designs', lastEditor: { by: 'ai', sessionId: 's1', sessionTitle: 'Rail designs', at: '2026-12-02T00:00:00.000Z' }, etag: 'e1',
  ...overrides,
});

describe('artifactCardFacts', () => {
  it('reads a found artifact: kind icon and label, one-line summary and its publishing session', () => {
    expect(artifactCardFacts('art_1', { artifacts: [artifact()], deleted: [], loaded: true })).toMatchObject({
      state: 'found',
      icon: 'globe',
      kind: 'HTML canvas',
      summary: 'Three visual directions for the Workspaces rail.',
      publisher: 'published by Rail designs',
    });
    expect(ARTIFACT_KINDS.markdown).toEqual({ icon: 'file-text', label: 'Markdown' });
    expect(ARTIFACT_KINDS.image).toEqual({ icon: 'image', label: 'Image' });
  });

  it('says workspace artifact when no session published it and trims an empty summary', () => {
    expect(artifactCardFacts('art_1', { artifacts: [artifact({ sessionId: null, sessionTitle: null, summary: '  ' })], deleted: [], loaded: true }))
      .toMatchObject({ state: 'found', summary: null, publisher: 'workspace artifact' });
  });

  it('reports a deleted artifact with its title and date, even when not loaded', () => {
    expect(artifactCardFacts('art_gone', {
      artifacts: [], deleted: [{ id: 'art_gone', title: 'Old rail mockup', deletedAt: '2026-12-20T10:00:00.000Z' }], loaded: false, loading: true,
    })).toEqual({ state: 'deleted', title: 'Old rail mockup', deletedAt: '2026-12-20T10:00:00.000Z' });
  });

  it('waits while the list is loading and then says the artifact is not in this workspace', () => {
    expect(artifactCardFacts('art_other', { artifacts: [], deleted: [], loaded: false })).toEqual({ state: 'loading' });
    expect(artifactCardFacts('art_other', { artifacts: [], deleted: [], loaded: false, loading: true })).toEqual({ state: 'loading' });
    expect(artifactCardFacts('art_other', { artifacts: [], deleted: [], loaded: true })).toEqual({ state: 'missing' });
    expect(artifactCardFacts('', { artifacts: [], deleted: [], loaded: true })).toEqual({ state: 'missing' });
  });
});
