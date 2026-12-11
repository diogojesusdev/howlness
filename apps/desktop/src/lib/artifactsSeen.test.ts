import { beforeEach, describe, expect, it } from 'vitest';
import type { RepoArtifact } from '@howlness/protocol';
import { isUnseen, markSeen, readSeen, unseenCount, writeSeen } from './artifactsSeen';

const artifact = (id: string, etag = 'e1', by: 'user' | 'ai' = 'ai'): RepoArtifact => ({
  id,
  scopeId: 'scope',
  title: id,
  kind: 'markdown',
  filename: `${id}.md`,
  mime: 'text/markdown',
  size: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  sessionId: 's1',
  lastEditor: { by, at: '2026-01-01T00:00:00.000Z' },
  etag,
});

/** The unit environment is plain Node: a small localStorage stands in for the browser's. */
beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
});

describe('what the user has seen of a repo\'s artifacts', () => {
  it('counts an artifact as new until it is opened, and as new again when an agent changes it', () => {
    const list = [artifact('a'), artifact('b')];
    expect(unseenCount(list, {})).toBe(2);
    const seen = markSeen({}, list[0]!, list);
    expect(isUnseen(list[0]!, seen)).toBe(false);
    expect(isUnseen(list[1]!, seen)).toBe(true);
    expect(isUnseen(artifact('a', 'e2'), seen)).toBe(true);
  });

  it('does not flag the user\'s own edit as new', () => {
    expect(isUnseen(artifact('a', 'e2', 'user'), { a: 'e1' })).toBe(false);
  });

  it('forgets artifacts that were deleted', () => {
    const seen = markSeen({ gone: 'x', a: 'e1' }, artifact('a', 'e2'), [artifact('a', 'e2')]);
    expect(seen).toEqual({ a: 'e2' });
  });

  it('is kept per repo and survives bad stored data', () => {
    writeSeen('r1', { a: 'e2' });
    expect(readSeen('r1')).toEqual({ a: 'e2' });
    expect(readSeen('r2')).toEqual({});
    localStorage.setItem('howlness.repoArtifactsSeen.r3', '{not json');
    expect(readSeen('r3')).toEqual({});
    localStorage.setItem('howlness.repoArtifactsSeen.r4', JSON.stringify({ a: 1, b: 'e', c: null }));
    expect(readSeen('r4')).toEqual({ b: 'e' });
  });
});
