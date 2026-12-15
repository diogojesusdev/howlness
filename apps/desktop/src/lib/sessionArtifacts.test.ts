import { describe, expect, it } from 'vitest';
import type { RepoArtifact } from '@howlness/protocol';
import { sessionArtifactList, workspaceArtifactCount } from './sessionArtifacts';

const artifact = (id: string, sessionId: string | null): RepoArtifact => ({
  id,
  scopeId: 'f-shop',
  title: id,
  kind: 'markdown',
  filename: `${id}.md`,
  mime: 'text/markdown',
  size: 12,
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  sessionId,
  lastEditor: { by: 'ai', at: '2026-01-01T10:00:00.000Z' },
  etag: `etag-${id}`,
});

describe('what the workspace has', () => {
  const all = [artifact('a', 's1'), artifact('b', 'gone')];

  it('counts every artifact of the loaded workspace, a deleted session\'s included', () => {
    expect(workspaceArtifactCount('f-shop', 'f-shop', all)).toBe(2);
  });

  it('is 0 while another workspace\'s collection is loaded, or with no workspace', () => {
    expect(workspaceArtifactCount('f-shop', 'f-garden', all)).toBe(0);
    expect(workspaceArtifactCount('f-shop', null, all)).toBe(0);
    expect(workspaceArtifactCount('', 'f-shop', all)).toBe(0);
  });
});

describe('the artifacts of one session', () => {
  it('lists what this session published, in the order the workspace keeps them', () => {
    const all = [artifact('a', 's1'), artifact('b', 's2'), artifact('c', 's1')];
    expect(sessionArtifactList({ scopeId: 'f-shop', sessionId: 's1', loadedScope: 'f-shop', artifacts: all }).map((item) => item.id))
      .toEqual(['a', 'c']);
  });

  it('is empty with no session open, and for a draft', () => {
    const all = [artifact('a', 's1')];
    expect(sessionArtifactList({ scopeId: 'f-shop', sessionId: null, loadedScope: 'f-shop', artifacts: all })).toEqual([]);
  });

  it('is empty while the loaded artifacts belong to another workspace', () => {
    const all = [artifact('a', 's1')];
    expect(sessionArtifactList({ scopeId: 'f-shop', sessionId: 's1', loadedScope: 'f-garden', artifacts: all })).toEqual([]);
  });

  it('puts an artifact of another session on top when it was opened here', () => {
    const all = [artifact('mine', 's1'), artifact('theirs', 's2')];
    const list = sessionArtifactList({ scopeId: 'f-shop', sessionId: 's1', loadedScope: 'f-shop', artifacts: all, pinnedId: 'theirs' });
    expect(list.map((item) => item.id)).toEqual(['theirs', 'mine']);
  });

  it('does not list the open artifact twice when it is this session’s own', () => {
    const all = [artifact('a', 's1'), artifact('b', 's1')];
    const list = sessionArtifactList({ scopeId: 'f-shop', sessionId: 's1', loadedScope: 'f-shop', artifacts: all, pinnedId: 'b' });
    expect(list.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('ignores an open artifact that is not in the workspace any more', () => {
    const all = [artifact('a', 's1')];
    expect(sessionArtifactList({ scopeId: 'f-shop', sessionId: 's1', loadedScope: 'f-shop', artifacts: all, pinnedId: 'gone' }).map((item) => item.id))
      .toEqual(['a']);
  });
});
