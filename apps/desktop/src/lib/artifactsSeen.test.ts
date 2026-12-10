import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionArtifact } from '@howlness/protocol';
import { isUnseen, markSeen, readSeen, unseenCount, writeSeen } from './artifactsSeen';

const artifact = (id: string, revision = 1): SessionArtifact => ({
  id,
  title: id,
  kind: 'markdown',
  source: 'stored',
  path: `${id}.md`,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  revision,
});

/** The unit environment is plain Node: a small localStorage stands in for the browser's. */
beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
});

describe('what the user has seen of a session\'s artifacts', () => {
  it('counts an artifact as new until it is opened, and as new again when it is updated', () => {
    const list = [artifact('a'), artifact('b')];
    expect(unseenCount(list, {})).toBe(2);
    const seen = markSeen({}, list[0]!, list);
    expect(isUnseen(list[0]!, seen)).toBe(false);
    expect(isUnseen(list[1]!, seen)).toBe(true);
    expect(isUnseen(artifact('a', 2), seen)).toBe(true);
  });

  it('never goes back to an older revision', () => {
    const list = [artifact('a', 3)];
    const seen = markSeen(markSeen({}, artifact('a', 3), list), artifact('a', 2), list);
    expect(seen).toEqual({ a: 3 });
  });

  it('forgets artifacts that were dismissed', () => {
    const seen = markSeen({ gone: 4, a: 1 }, artifact('a', 2), [artifact('a', 2)]);
    expect(seen).toEqual({ a: 2 });
  });

  it('is kept per session and survives bad stored data', () => {
    writeSeen('s1', { a: 2 });
    expect(readSeen('s1')).toEqual({ a: 2 });
    expect(readSeen('s2')).toEqual({});
    localStorage.setItem('howlness.artifactsSeen.s3', '{not json');
    expect(readSeen('s3')).toEqual({});
    localStorage.setItem('howlness.artifactsSeen.s4', JSON.stringify({ a: 'x', b: 2, c: null }));
    expect(readSeen('s4')).toEqual({ b: 2 });
  });
});
