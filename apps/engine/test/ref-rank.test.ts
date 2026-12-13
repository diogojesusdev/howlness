import { describe, expect, it } from 'vitest';
import { RANK_WEIGHTS, attachmentAffinity, matchClass, rankCandidates, scoreItem, type DraftAttachment, type RankItem, type RankContext } from '../src/ref-rank.js';

const context = (query: string, attachments: DraftAttachment[] = [], cwd = '/repo'): RankContext => ({ query, attachments, cwd });

const file = (id: string, extra: Partial<RankItem> = {}): RankItem => ({
  group: 'files',
  ref: { kind: 'file', id },
  label: id.split('/').pop() ?? id,
  detail: id,
  match: [id, id.split('/').pop() ?? id],
  path: id,
  ...extra,
});

const session = (id: string, title: string, order = 0): RankItem => ({ group: 'sessions', ref: { kind: 'session', id }, label: title, match: [title], order });

const branch = (id: string, current = false, order = 0): RankItem => ({
  group: 'scm',
  ref: { kind: 'branch', id },
  label: id,
  match: [id],
  order,
  ...(current ? { current: true } : {}),
});

const att = (number: number, name: string, kind: 'image' | 'text' | 'document'): RankItem => ({
  group: 'attachments',
  ref: { kind: 'att', id: String(number) },
  label: `${kind === 'image' ? 'image' : 'file'} #${number}`,
  detail: name,
  match: [name, `#${number}`],
});

const groupsOf = (rows: ReturnType<typeof rankCandidates>) => rows.map((row) => row.group);
const ids = (rows: ReturnType<typeof rankCandidates>) => rows.map((row) => row.ref.id);

describe('match classes', () => {
  it('reads an exact name above a prefix above a word start above a substring above a fuzzy subsequence', () => {
    expect(matchClass('app', 'app')).toBe('exact');
    expect(matchClass('app', 'app.tsx')).toBe('prefix');
    expect(matchClass('app', 'src/app.ts')).toBe('word');
    expect(matchClass('app', 'mysapp.ts')).toBe('substring');
    expect(matchClass('app', 'a-p-p.ts')).toBe('fuzzy');
    expect(matchClass('appp', 'app.ts')).toBeNull();
    expect(matchClass('', 'app.ts')).toBeNull();
  });

  it('scores the classes far apart, so no bonus below can cross one', () => {
    const ordered = ['exact', 'prefix', 'word', 'substring', 'fuzzy'] as const;
    for (let index = 1; index < ordered.length; index += 1) {
      expect(RANK_WEIGHTS.match[ordered[index - 1]!] - RANK_WEIGHTS.match[ordered[index]!]).toBeGreaterThanOrEqual(150);
    }
  });
});

describe('ranking rows', () => {
  it('puts a name that starts with the query above one that only contains it', () => {
    expect(ids(rankCandidates([file('src/myapp.ts'), file('src/app.ts')], context('app')))).toEqual(['src/app.ts', 'src/myapp.ts']);
  });

  it('orders whole blocks by their best row, keeping a group contiguous', () => {
    const rows = rankCandidates([session('s1', 'the app parser'), file('src/myapp.ts'), file('src/app.ts')], context('app'));
    // `app.ts` makes the files block the best one; `myapp.ts` rides above `s1` in that same block.
    expect(ids(rows)).toEqual(['src/app.ts', 'src/myapp.ts', 's1']);
  });

  it('lifts what looks like the draft\'s attachment above an unrelated match, and offers the attachment first', () => {
    const draft: DraftAttachment[] = [{ name: 'login.png', kind: 'image', number: 1 }];
    const rows = rankCandidates(
      [file('src/logbook.ts'), file('src/login.ts'), branch('feat/login'), att(1, 'login.png', 'image')],
      context('log', draft),
    );
    // `login.ts` shares the attachment's stem; `logbook.ts` merely starts with the letters.
    expect(ids(rows)).toEqual(['1', 'src/login.ts', 'src/logbook.ts', 'feat/login']);
    expect(groupsOf(rows)[0]).toBe('attachments');
  });

  it('counts an attachment folder and its kind, and only the best attachment', () => {
    const draft: DraftAttachment[] = [{ name: 'login.png', kind: 'image', number: 1 }, { name: 'notes.md', kind: 'document', number: 2 }];
    const image = file('shots/graph.png');
    expect(attachmentAffinity(image, draft)).toBe(RANK_WEIGHTS.attachment.folder + RANK_WEIGHTS.attachment.kind);
    const named = file('docs/images/login.ts');
    expect(attachmentAffinity(named, draft)).toBe(RANK_WEIGHTS.attachment.stem + RANK_WEIGHTS.attachment.folder);
    const prefix = file('src/login-page.ts');
    expect(attachmentAffinity(prefix, draft)).toBe(RANK_WEIGHTS.attachment.stemPrefix);
    expect(attachmentAffinity(file('src/app.ts'), draft)).toBe(0);
    // The row the draft carries leads; one this session already holds is only referenceable.
    expect(attachmentAffinity(att(2, 'notes.md', 'document'), draft)).toBe(RANK_WEIGHTS.attachment.self);
    expect(attachmentAffinity(att(7, 'old.png', 'image'), draft)).toBe(RANK_WEIGHTS.attachment.stored);
    expect(attachmentAffinity(image, [])).toBe(0);
  });

  it('keeps a group prior from ever beating a better match', () => {
    // A session title matched exactly (prior 0) still leads a file that only shares a prefix (prior 20).
    const rows = rankCandidates([file('src/release.ts'), session('s1', 'release')], context('release'));
    expect(ids(rows)).toEqual(['s1', 'src/release.ts']);
  });

  it('prefers the session folder and a shallow path over a deeper one', () => {
    const rows = rankCandidates([file('src/lib/deep/app.ts'), file('src/app.ts')], context('app'));
    expect(ids(rows)).toEqual(['src/app.ts', 'src/lib/deep/app.ts']);
    const own = rankCandidates([
      { group: 'workspaces', ref: { kind: 'workspace', id: 'other' }, label: 'other', match: ['other'], path: '/elsewhere/other' },
      { group: 'workspaces', ref: { kind: 'workspace', id: 'mine' }, label: 'mine', match: ['mine'], path: '/repo' },
    ], context('', [], '/repo'));
    expect(ids(own)).toEqual(['mine', 'other']);
  });

  it('ranks an empty query by what the draft is about, then by the session\'s git state and freshness', () => {
    const draft: DraftAttachment[] = [{ name: 'login.png', kind: 'image', number: 1 }];
    const rows = rankCandidates([
      session('s1', 'Fix the parser', 0),
      att(1, 'login.png', 'image'),
      branch('feat/login'),
      branch('main', true, 1),
      file('src/login.ts'),
    ], context('', draft));
    expect([...new Set(groupsOf(rows))]).toEqual(['attachments', 'scm', 'files', 'sessions']);
    // The attachment the draft carries comes first, then this session's own branch and its uncommitted diff, then the
    // file named like the attachment, then the other branch.
    expect(ids(rows)).toEqual(['1', 'main', 'feat/login', 'src/login.ts', 's1']);
  });

  it('drops every row the query does not match, and caps each group', () => {
    const many = Array.from({ length: 12 }, (_, index) => file(`src/app${String(index).padStart(2, '0')}.ts`));
    expect(rankCandidates([file('src/app.ts'), session('s1', 'nothing here')], context('app'))).toHaveLength(1);
    expect(rankCandidates(many, context('app'), 8)).toHaveLength(8);
    expect(rankCandidates(many, context('app'), 3)).toHaveLength(3);
  });

  it('scores nothing for a candidate the query misses', () => {
    expect(scoreItem(file('src/app.ts'), context('zzz'))).toBeNull();
    expect(scoreItem(file('src/app.ts'), context('app'))).toBeGreaterThan(0);
  });
});
