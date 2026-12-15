import { beforeEach, describe, expect, it } from 'vitest';
import { readCommentFolds, writeCommentFolds } from './prCommentState';

beforeEach(() => {
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
});

describe('remembering review comment folds', () => {
  it('restores each comment independently, including an explicit expanded state', () => {
    writeCommentFolds('scope|clone|repo|130', { thread1: true, thread2: false });
    expect(readCommentFolds('scope|clone|repo|130')).toEqual({ thread1: true, thread2: false });
    expect(readCommentFolds('scope|clone|repo|131')).toEqual({});
    expect(readCommentFolds('scope|worktree|repo|130')).toEqual({});
  });

  it('ignores damaged preferences without folding comments unexpectedly', () => {
    localStorage.setItem('howlness.prComments.folded.pr', '{broken');
    expect(readCommentFolds('pr')).toEqual({});
    localStorage.setItem('howlness.prComments.folded.pr', JSON.stringify({ a: true, b: 'true', c: null }));
    expect(readCommentFolds('pr')).toEqual({ a: true });
  });
});
