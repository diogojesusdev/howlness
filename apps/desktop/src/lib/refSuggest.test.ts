import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentRef, RefCandidate } from '@howlness/protocol';

const get = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ api: { get } }));

import { attachmentCandidates, bestIndex, clearCandidateCache, loadCandidates, orderCandidates, quietCandidates } from './refSuggest';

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

describe('engine answer cache', () => {
  const request = { scopeId: 'f-1', sessionId: 's-1', query: 'com', attachments: [] };
  const answer = (rows: RefCandidate[]) => ({ candidates: rows });
  beforeEach(() => {
    get.mockReset();
    clearCandidateCache();
  });

  it('asks the engine once for the same query and reuses the answer across keystrokes that come back to it', async () => {
    get.mockResolvedValue(answer([c('files', 'file', 'src/composer.ts', 'composer.ts')]));
    const first = await loadCandidates(request);
    const second = await loadCandidates({ ...request, query: 'com' });
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]![0]).toContain('/api/refs/suggest?');
    expect(get.mock.calls[0]![0]).toContain('q=com');
    expect(second).toEqual(first);
    await loadCandidates({ ...request, query: 'change' });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('shares one request between two callers asking the same query at once', async () => {
    let release: (value: unknown) => void = () => {};
    get.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const a = loadCandidates(request);
    const b = loadCandidates({ ...request });
    expect(get).toHaveBeenCalledTimes(1);
    release(answer([c('files', 'file', 'src/composer.ts', 'composer.ts')]));
    await expect(Promise.all([a, b])).resolves.toHaveLength(2);
  });

  it('does not cache a failed request, so the next keystroke tries again', async () => {
    get.mockRejectedValueOnce(new Error('engine offline'));
    await expect(loadCandidates(request)).rejects.toThrow('engine offline');
    get.mockResolvedValueOnce(answer([c('files', 'file', 'src/composer.ts', 'composer.ts')]));
    await expect(loadCandidates(request)).resolves.toHaveLength(1);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('keeps the page attachments in the key and merges the current ones even from a cached answer', async () => {
    const shot = { id: 'a1', name: 'login.png', kind: 'image', mime: 'image/png', size: 1, number: 1 } as AttachmentRef;
    get.mockResolvedValue(answer([c('files', 'file', 'src/login.ts', 'login.ts')]));
    await loadCandidates({ ...request, query: '', attachments: [] });
    await loadCandidates({ ...request, query: '', attachments: [shot] });
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1]![0]).toContain('att=image');
    const again = await loadCandidates({ ...request, query: '', attachments: [shot] });
    expect(get).toHaveBeenCalledTimes(2);
    expect(again.map((row) => row.ref.kind)).toEqual(expect.arrayContaining(['file', 'att']));
  });
});
