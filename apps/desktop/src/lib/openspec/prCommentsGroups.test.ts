import { describe, expect, it } from 'vitest';
import type { AddressedStatus, AddressedVerdict, PrCommentItem } from '@howlness/protocol';
import { commentGroups } from './prCommentsGroups';

const mark = (status: AddressedStatus): AddressedVerdict => ({ status, evidence: 'Marked by you', at: '2026-01-01T00:00:00Z', sha: null, manual: true });
const item = (n: number, over: Partial<PrCommentItem> = {}): PrCommentItem => ({
  id: `T${n}`, n, kind: 'thread', commentId: 100 + n, path: 'src/a.ts', line: n, outdated: false, resolved: false,
  author: 'rev', bot: false, body: `Comment ${n}`, createdAt: null, url: null, diffHunk: '',
  messages: [], handledBy: null, ...over,
});

describe('triage comment groups', () => {
  it('keeps addressed comments out of open and lists them in their own unmarkable group', () => {
    const groups = commentGroups([
      item(1),
      item(2, { addressed: mark('addressed') }),
      item(3, { addressed: mark('not-addressed') }),
      item(4, { handledBy: 'author-reply' }),
      item(5, { resolved: true, handledBy: 'resolved' }),
    ]);
    expect(groups.map((group) => [group.key, group.list.map((entry) => entry.n), group.pickable])).toEqual([
      ['open', [1, 3], true],
      ['addressed', [2], false],
      ['handled', [4], true],
      ['resolved', [5], true],
    ]);
    expect(groups.find((group) => group.key === 'addressed')).toMatchObject({ title: 'Addressed', hint: 'marked as addressed, no longer open' });
  });

  it('hides resolved comments in triage but keeps addressed ones findable and not selectable', () => {
    const groups = commentGroups([
      item(1, { addressed: mark('addressed') }),
      item(2, { resolved: true, handledBy: 'resolved' }),
      item(3),
    ], true);
    expect(groups.map((group) => group.key)).toEqual(['open', 'addressed', 'handled']);
    expect(groups.find((group) => group.key === 'addressed')).toMatchObject({ pickable: false, list: [expect.objectContaining({ n: 1 })] });
    expect(groups.find((group) => group.key === 'open')?.list.map((entry) => entry.n)).toEqual([3]);
  });
});
