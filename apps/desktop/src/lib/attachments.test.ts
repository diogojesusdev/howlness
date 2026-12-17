import { describe, expect, it } from 'vitest';
import { knownAttachments } from './attachments';

const file = (id: string, number?: number) => ({ id, number, name: `${id}.png`, kind: 'image' as const, mime: 'image/png', size: 10 });

describe('the attachments a prompt may name', () => {
  it('reads the lists in order, so the draft wins over the same file in the thread', () => {
    expect(knownAttachments([file('a', 1)], [file('a', 1), file('b', 2)]).map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('keeps one entry per number, the first list winning a number two files claim', () => {
    const merged = knownAttachments([file('draft', 2)], [file('thread', 2)]);
    expect(merged.map((item) => item.id)).toEqual(['draft']);
  });

  it('keeps an unnumbered file (uploaded before its session existed) apart by its id', () => {
    expect(knownAttachments([file('a'), file('b')], [file('a')]).map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('takes the queue and the thread together, and nothing for a missing list', () => {
    expect(knownAttachments(undefined, [file('queued', 3)], [], [file('thread', 1)]).map((item) => item.number)).toEqual([3, 1]);
    expect(knownAttachments()).toEqual([]);
  });
});
