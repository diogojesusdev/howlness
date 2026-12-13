import { describe, expect, it } from 'vitest';
import type { AttachmentRef, RefCandidate } from '@howlness/protocol';
import { attachmentCandidates, bestIndex, orderCandidates, quietCandidates } from './refSuggest';

const c = (group: RefCandidate['group'], kind: RefCandidate['ref']['kind'], id: string, label = id): RefCandidate => ({ group, ref: { kind, id }, label });

describe('menu rows', () => {
  it('keeps the engine\'s block order and caps each group so none drowns the others', () => {
    const rows = [c('files', 'file', 'a'), c('files', 'file', 'b'), c('files', 'file', 'c'), c('sessions', 'session', 's1'), c('openspec', 'change', 'x')];
    expect(orderCandidates(rows, 2).map((row) => row.ref.id)).toEqual(['a', 'b', 's1', 'x']);
  });

  it('keeps a block together wherever its rows arrive', () => {
    const rows = [c('files', 'file', 'a'), c('attachments', 'att', '1'), c('sessions', 'session', 's1'), c('attachments', 'att', '2')];
    expect(orderCandidates(rows).map((row) => row.ref.id)).toEqual(['a', '1', '2', 's1']);
  });

  it('offers the draft\'s attachments by number, newest first, filtered by name or number', () => {
    const files = [
      { id: 'a', name: 'login.png', kind: 'image', mime: 'image/png', size: 1, number: 1 },
      { id: 'b', name: 'spec.pdf', kind: 'document', mime: 'application/pdf', size: 1, number: 2 },
      { id: 'c', name: 'no-number.png', kind: 'image', mime: 'image/png', size: 1 },
    ] as AttachmentRef[];
    expect(attachmentCandidates(files, '').map((row) => row.label)).toEqual(['file #2', 'image #1']);
    expect(attachmentCandidates(files, 'login').map((row) => [row.label, row.detail])).toEqual([['image #1', 'login.png']]);
    expect(attachmentCandidates(files, '#2').map((row) => row.label)).toEqual(['file #2']);
  });
});

describe('quiet suggestions', () => {
  const found = [
    c('files', 'file', 'src/composer.ts', 'composer.ts'),
    c('files', 'folder', 'src/components', 'components'),
    c('scm', 'branch', 'main'),
    c('scm', 'branch', 'feat/login'),
    c('scm', 'commit', 'abcdef0123'),
    c('sessions', 'session', 's1', 'composer fix'),
    c('artifacts', 'artifact', 'a1', 'Composer notes'),
    c('openspec', 'change', 'add-login'),
  ];

  it('suggests a file, folder, artifact or change whose name starts with the word', () => {
    expect(quietCandidates('com', found).map((row) => row.ref.id)).toEqual(['src/composer.ts', 'src/components', 'a1']);
    expect(quietCandidates('add', found).map((row) => row.ref.id)).toEqual(['add-login']);
  });

  it('stays quiet for common words, sessions and anything that is not a clear prefix', () => {
    expect(quietCandidates('main', found)).toEqual([]);
    expect(quietCandidates('fix', found)).toEqual([]);
    expect(quietCandidates('ser', found)).toEqual([]);
    expect(quietCandidates('feat/lo', found).map((row) => row.ref.id)).toEqual(['feat/login']);
    expect(quietCandidates('abcdef0', found).map((row) => row.ref.id)).toEqual(['abcdef0123']);
  });

  it('shows three at most', () => {
    const many = Array.from({ length: 6 }, (_, index) => c('files', 'file', `src/app${index}.ts`, `app${index}.ts`));
    expect(quietCandidates('app', many)).toHaveLength(3);
  });
});

describe('bestIndex', () => {
  it('takes the strongest match, not the first group', () => {
    const rows: RefCandidate[] = [
      { group: 'scm', ref: { kind: 'branch', id: 'howl/fix-orch-header' }, label: 'howl/fix-orch-header' },
      { group: 'files', ref: { kind: 'file', id: 'README.md' }, label: 'README.md', detail: 'README.md' },
    ];
    expect(bestIndex(rows, 'READ')).toBe(1);
    expect(bestIndex(rows, '')).toBe(0);
  });
});
