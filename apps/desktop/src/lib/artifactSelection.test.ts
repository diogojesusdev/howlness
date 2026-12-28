import { describe, expect, it } from 'vitest';
import type { RepoArtifact } from '@howlness/protocol';
import { allSelected, deletePrompt, keepListed, toggleSelected } from './artifactSelection';

const artifact = (id: string, sessionId: string | null = 's1', orphan = false): RepoArtifact => ({
  id,
  scopeId: 'f-shop',
  title: `Title ${id}`,
  kind: 'markdown',
  filename: `${id}.md`,
  mime: 'text/markdown',
  size: 1,
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  sessionId,
  ...(orphan ? { orphan: true } : {}),
  lastEditor: { by: 'ai', at: '2026-01-01T10:00:00.000Z' },
  etag: id,
});

describe('picking artifacts to delete', () => {
  it('toggles one id without touching the others', () => {
    expect(toggleSelected(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleSelected(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('drops ticks of artifacts that are gone, and keeps the same array when nothing changed', () => {
    const ticks = ['a', 'b'];
    expect(keepListed(ticks, [artifact('a')])).toEqual(['a']);
    expect(keepListed(ticks, [artifact('a'), artifact('b'), artifact('c')])).toBe(ticks);
  });

  it('knows when every listed artifact is ticked, never for an empty list', () => {
    expect(allSelected(['a', 'b'], [artifact('a'), artifact('b')])).toBe(true);
    expect(allSelected(['a'], [artifact('a'), artifact('b')])).toBe(false);
    expect(allSelected([], [])).toBe(false);
  });
});

describe('the question before deleting', () => {
  it('names the count for a selection and for Delete all', () => {
    const two = [artifact('a'), artifact('b')];
    expect(deletePrompt(two, 'selected', 's1')).toMatchObject({ title: 'Delete 2 artifacts?', action: 'Delete 2 artifacts', tone: 'danger' });
    expect(deletePrompt(two, 'all', 's1').title).toBe('Delete all 2 artifacts of this session?');
  });

  it('names the artifact when only one is left, and warns about one from another session', () => {
    const prompt = deletePrompt([artifact('a', 's2')], 'all', 's1');
    expect(prompt.title).toBe('Delete “Title a”?');
    expect(prompt.body).toContain('published by another session');
  });

  it('does not talk about links for artifacts whose session is gone', () => {
    expect(deletePrompt([artifact('a', 's1', true), artifact('b', null)], 'selected', 's1').body).not.toContain('link');
  });
});
