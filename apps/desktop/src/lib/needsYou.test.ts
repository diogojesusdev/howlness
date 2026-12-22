import type { SessionSummary } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { needsYou } from './needsYou';

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: '2026-12-09T10:00:00.000Z', updatedAt: '2026-12-09T10:00:00.000Z', cwd: '/x', costUsd: 0, tokens: 0, ...over,
});
const ids = (list: ReturnType<typeof needsYou>) => list.map((need) => `${need.session.id}:${need.kind}`);

describe('what needs the user', () => {
  it('lists questions before failures, and failures only until they were read', () => {
    const list = [session('failed', { state: 'error' }), session('asks', { state: 'running', hasQuestions: true }), session('works', { state: 'running' }), session('done')];
    expect(ids(needsYou(list, () => true))).toEqual(['asks:question', 'failed:failed']);
    expect(ids(needsYou(list, () => false))).toEqual(['asks:question']);
  });
  it('leaves out archived sessions and a question another session answers', () => {
    const list = [session('old', { state: 'needs', archivedAt: '2026-12-09T11:00:00.000Z' }), session('sub', { state: 'needs', questionFor: 'lead' } as unknown as Partial<SessionSummary>)];
    expect(needsYou(list, () => true)).toEqual([]);
  });
  it('shows a finished review until it was read', () => {
    const review = session('review', { reviewId: 'r1' } as Partial<SessionSummary>);
    expect(ids(needsYou([review], () => true))).toEqual(['review:review']);
    expect(needsYou([review], () => false)).toEqual([]);
  });
});
