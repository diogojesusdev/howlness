import { describe, expect, it } from 'vitest';
import type { ChangeReviewDoc, SessionSummary } from '@howlness/protocol';
import { describeReview, groupReviews, orderReviews, parseReviewName, provenance, reviewSession, reviewWhen, splitReviews, stepReview } from './reviewFiles';

const NOW = new Date(2026, 11, 7, 18, 0);
const doc = (name: string, at: string | Date, extra: Partial<ChangeReviewDoc> = {}): ChangeReviewDoc => ({
  name,
  repo: name.replace(/\.md$/, ''),
  at: at instanceof Date ? at.toISOString() : at,
  size: 10,
  stale: false,
  changedAt: null,
  sources: [],
  ...extra,
});
const local = (month: number, day: number, hour: number, minute: number, year = 2026) => new Date(year, month - 1, day, hour, minute);

describe('parseReviewName', () => {
  it('reads the repo, the local time stamp and the kind', () => {
    const parsed = parseReviewName('equipment-planning-ui-20261204-1053-code-review.md')!;
    expect(parsed.repo).toBe('equipment-planning-ui');
    expect(parsed.kind).toBe('code-review');
    expect(parsed.stamp.getTime()).toBe(local(12, 4, 10, 53).getTime());
  });

  it('accepts a name without a kind and rejects what is not a stamp', () => {
    expect(parseReviewName('widgets-20261204-1053.md')?.repo).toBe('widgets');
    expect(parseReviewName('widgets.md')).toBeNull();
    expect(parseReviewName('widgets-20261340-2561-code-review.md')).toBeNull();
  });
});

describe('reviewWhen', () => {
  it('says today and yesterday, then the date', () => {
    expect(reviewWhen(local(12, 7, 17, 30), NOW)).toBe('Today 17:30');
    expect(reviewWhen(local(12, 6, 14, 5), NOW)).toBe('Yesterday 14:05');
    expect(reviewWhen(local(12, 4, 10, 53), NOW)).toBe('4 Dec 10:53');
    expect(reviewWhen(local(11, 30, 9, 0, 2025), NOW)).toBe('30 Nov 2025 09:00');
  });
});

describe('describeReview', () => {
  it('names a delta review and a repo review, never by the raw file name', () => {
    const delta = describeReview(doc('delta-20261207-1730-code-review.md', local(12, 7, 17, 27)), NOW);
    expect(delta).toMatchObject({ kind: 'delta', title: 'Delta review', subtitle: 'All repos', when: 'Today 17:27' });
    const full = describeReview(doc('equipment_aggregator-20261207-1430-code-review.md', local(12, 7, 14, 31)), NOW);
    expect(full).toMatchObject({ kind: 'full', title: 'equipment_aggregator', subtitle: 'Full review', when: 'Today 14:31' });
  });

  it('falls back to the file name when it does not follow the pattern', () => {
    const other = describeReview(doc('notes.md', local(12, 6, 9, 0)), NOW);
    expect(other).toMatchObject({ kind: 'other', title: 'notes', subtitle: '', when: 'Yesterday 09:00' });
  });

  it('uses the name\'s stamp when the file time is missing, and shows no time when neither is known', () => {
    expect(describeReview(doc('widgets-20261204-1053-code-review.md', ''), NOW)).toMatchObject({ when: '4 Dec 10:53' });
    expect(describeReview(doc('notes.md', ''), NOW)).toMatchObject({ when: '', ms: null });
  });
});

describe('orderReviews and splitReviews', () => {
  const docs = [
    doc('a-20261204-1053-code-review.md', local(12, 4, 10, 53)),
    doc('notes.md', ''),
    doc('delta-20261207-1730-code-review.md', local(12, 7, 17, 27)),
    doc('b-20261207-1430-code-review.md', local(12, 7, 14, 31)),
  ];

  it('puts the newest first and a file with no time last', () => {
    expect(orderReviews(docs, NOW).map((entry) => entry.doc.name)).toEqual([
      'delta-20261207-1730-code-review.md',
      'b-20261207-1430-code-review.md',
      'a-20261204-1053-code-review.md',
      'notes.md',
    ]);
  });

  it('keeps a short list whole and folds the rest of a long one behind Older', () => {
    const entries = orderReviews(docs, NOW);
    expect(splitReviews(entries, 3)).toEqual({ recent: entries, older: [] });
    const many = orderReviews(Array.from({ length: 25 }, (_, index) => doc(`r${index}-20261201-1000-code-review.md`, local(12, 1, 10, index))), NOW);
    const split = splitReviews(many);
    expect(split.recent).toHaveLength(4);
    expect(split.older).toHaveLength(21);
    expect(split.recent[0]!.doc.name).toBe('r24-20261201-1000-code-review.md');
  });
});

describe('stepReview', () => {
  const entries = orderReviews([
    doc('a-20261207-1000-code-review.md', local(12, 7, 10, 0)),
    doc('b-20261206-1000-code-review.md', local(12, 6, 10, 0)),
  ], NOW);

  it('moves along the list and stops at its ends', () => {
    expect(stepReview(entries, 'a-20261207-1000-code-review.md', 1)?.doc.name).toBe('b-20261206-1000-code-review.md');
    expect(stepReview(entries, 'b-20261206-1000-code-review.md', 1)?.doc.name).toBe('b-20261206-1000-code-review.md');
    expect(stepReview(entries, 'a-20261207-1000-code-review.md', -1)?.doc.name).toBe('a-20261207-1000-code-review.md');
    expect(stepReview(entries, null, 1)?.doc.name).toBe('a-20261207-1000-code-review.md');
    expect(stepReview([], null, 1)).toBeNull();
  });
});

describe('groupReviews', () => {
  it('separates repos, newest review first inside each, and puts the repo reviewed last on top', () => {
    const list = orderReviews([
      doc('frontend-20261207-1000-full.md', local(12, 7, 10, 0)),
      doc('backend-20261207-1100-full.md', local(12, 7, 11, 0)),
      doc('frontend-20261207-1200-full.md', local(12, 7, 12, 0)),
      doc('delta-20261207-0900-delta.md', local(12, 7, 9, 0)),
    ], NOW);
    const groups = groupReviews(list);
    expect(groups.map((group) => group.title)).toEqual(['frontend', 'backend', 'Delta review']);
    expect(groups[0]!.entries.map((entry) => entry.doc.name)).toEqual(['frontend-20261207-1200-full.md', 'frontend-20261207-1000-full.md']);
  });
});

describe('the E2E Validation report', () => {
  it('shows e2e.md by what it is instead of its file name', () => {
    const entry = describeReview(doc('e2e.md', '2026-12-07T10:30:00Z'), NOW);
    expect(entry).toMatchObject({ kind: 'other', title: 'E2E validation', subtitle: '' });
  });
});

describe('reviewSession', () => {
  const session = (id: string, createdAt: string, extra: Record<string, unknown> = {}) =>
    ({ id, scopeId: 'ws', createdAt, updatedAt: createdAt, state: 'idle', openspec: { change: 'c', stage: 'Code review' }, ...extra }) as unknown as SessionSummary;
  const review = doc('x.md', '2026-12-07T10:30:00Z');

  it('finds the review session that was alive when the file was written, newest first', () => {
    const early = session('early', '2026-12-07T09:00:00Z', { updatedAt: '2026-12-07T09:30:00Z' });
    const mine = session('mine', '2026-12-07T10:00:00Z', { lastTurnEndedAt: '2026-12-07T10:31:00Z', updatedAt: '2026-12-07T10:31:00Z' });
    expect(reviewSession([early, mine], review, 'ws', 'c')?.id).toBe('mine');
  });

  it('says nothing when the session is gone, belongs to another change or is not a review', () => {
    const other = session('other', '2026-12-07T10:00:00Z', { openspec: { change: 'd', stage: 'Code review' }, updatedAt: '2026-12-07T10:31:00Z' });
    const apply = session('apply', '2026-12-07T10:00:00Z', { openspec: { change: 'c', stage: 'Apply' }, updatedAt: '2026-12-07T10:31:00Z' });
    expect(reviewSession([other, apply], review, 'ws', 'c')).toBeNull();
    expect(reviewSession([], review, 'ws', 'c')).toBeNull();
  });

  it('finds the E2E Validation session that wrote e2e.md, never the review session', () => {
    const e2e = session('e2e', '2026-12-07T10:00:00Z', { openspec: { change: 'c', stage: 'E2E Validation' }, updatedAt: '2026-12-07T10:31:00Z' });
    const reviewRun = session('review', '2026-12-07T10:00:00Z', { updatedAt: '2026-12-07T10:31:00Z' });
    const report = doc('e2e.md', '2026-12-07T10:30:00Z');
    expect(reviewSession([reviewRun, e2e], report, 'ws', 'c')?.id).toBe('e2e');
    expect(reviewSession([e2e], review, 'ws', 'c')).toBeNull();
  });
});

describe('reviewSession with a run record', () => {
  const found = { id: 'wrote-it', scopeId: 'ws', createdAt: '2026-12-07T10:00:00Z', updatedAt: '2026-12-07T10:31:00Z', state: 'idle', openspec: { change: 'c', stage: 'Code review' } } as unknown as SessionSummary;
  const withRun = (sessionId: string) => doc('x.md', '2026-12-07T10:30:00Z', { run: { sessionId, stage: 'Code review', startedAt: '2026-12-07T10:00:00Z', code: [] } });

  it('names the session the engine recorded, and none once it was deleted', () => {
    expect(reviewSession([found], withRun('wrote-it'), 'ws', 'c')?.id).toBe('wrote-it');
    expect(reviewSession([found], withRun('deleted'), 'ws', 'c')).toBeNull();
  });
});

describe('provenance', () => {
  const state = (commit: string | null, dirty = 0) => ({ name: 'widgets', branch: 'feat/x', commit, dirty, dirtyFiles: [] });
  const reviewed = doc('widgets.md', '2026-12-07T10:30:00Z', { run: { sessionId: 's', stage: 'Code review', startedAt: '2026-12-07T10:00:00Z', code: [state('aaaaaaa1', 2)] } });

  it('says where the repo is now against the commit that was reviewed', () => {
    expect(provenance(reviewed, [state('bbbbbbb2', 1)])).toMatchObject([{ commit: 'aaaaaaa1', dirty: 2, movedTo: 'bbbbbbb2', dirtyNow: 1 }]);
    expect(provenance(reviewed, [state('aaaaaaa1')])).toMatchObject([{ movedTo: null, dirtyNow: 0 }]);
    expect(provenance(reviewed)).toMatchObject([{ movedTo: null }]);
  });

  it('is empty for a review the app did not see start', () => {
    expect(provenance(doc('old.md', '2026-12-07T10:30:00Z'))).toEqual([]);
  });
});
