import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { countSummarySession, emptySummaryCounts, railSummaryState, summaryMark } from './railSummary';

const session = (id: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 's1', title: id, kind: 'work', state: 'idle', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  cwd: '/tmp', costUsd: 0, tokens: 0, ...extra,
} as SessionSummary);

const needs = session('needs', { state: 'needs' });
const question = session('question', { state: 'running', hasQuestions: true });
const approval = session('approval', { state: 'running', hasQuestions: true, awaitsApproval: true });
const failed = session('failed', { state: 'error' });
const interrupted = session('interrupted', { state: 'interrupted' });
const running = session('running', { state: 'running' });
const idle = session('idle', { state: 'idle' });
const done = session('done', { state: 'idle', lastTurnEndedAt: '2026-01-01T00:01:00Z' });
const archived = session('archived', { state: 'error', archivedAt: '2026-01-01T00:02:00Z' });
const hook = session('hook', { state: 'error', hookRun: true });

describe('what a folded rail section shows for the sessions inside', () => {
  it('shows the most urgent state: needs over failed over running', () => {
    expect(railSummaryState([idle, running, failed, question])).toEqual({
      state: 'needs', approval: false, title: 'A session waits for your answer',
    });
    expect(railSummaryState([done, running, interrupted, needs])).toEqual({
      state: 'needs', approval: false, title: 'A session waits for your answer',
    });
    expect(railSummaryState([idle, running, interrupted])).toEqual({
      state: 'failed', approval: false, title: 'A session failed or was interrupted',
    });
    expect(railSummaryState([idle, running, failed])).toEqual({
      state: 'failed', approval: false, title: 'A session failed or was interrupted',
    });
    expect(railSummaryState([done, running])).toEqual({
      state: 'running', approval: false, title: 'A session is working',
    });
  });

  it('marks a tool approval waiting among needs sessions with the shield', () => {
    expect(railSummaryState([question, approval])).toEqual({
      state: 'needs', approval: true, title: 'A session asks for a tool permission',
    });
    expect(railSummaryState([approval, failed, running])).toMatchObject({ state: 'needs', approval: true });
  });

  it('shows nothing when every session is idle, finished or archived', () => {
    expect(railSummaryState([])).toBeNull();
    expect(railSummaryState([idle, done])).toBeNull();
    expect(railSummaryState([archived, done])).toBeNull();
    expect(railSummaryState([hook, idle])).toBeNull();
  });

  it('counts review sessions like any other session of the group that holds them', () => {
    const review = session('review', { kind: 'review', state: 'interrupted' });
    const reviewNeeds = session('review-needs', { kind: 'review', state: 'needs', awaitsApproval: true });
    expect(railSummaryState([idle, review])).toEqual({
      state: 'failed', approval: false, title: 'A session failed or was interrupted',
    });
    expect(railSummaryState([reviewNeeds, review])).toMatchObject({ state: 'needs', approval: true });
  });

  it('builds the same mark from the counts a workspace row keeps', () => {
    const counts = emptySummaryCounts();
    for (const item of [idle, done, running, failed, archived, hook]) countSummarySession(counts, item);
    expect(counts).toEqual({ needs: 0, approvals: 0, failed: 1, running: 1 });
    expect(summaryMark(counts)).toEqual({ state: 'failed', approval: false, title: 'A session failed or was interrupted' });

    countSummarySession(counts, approval);
    expect(counts).toEqual({ needs: 1, approvals: 1, failed: 1, running: 1 });
    expect(summaryMark(counts)).toEqual({ state: 'needs', approval: true, title: 'A session asks for a tool permission' });

    countSummarySession(counts, question);
    expect(summaryMark(counts)).toEqual({ state: 'needs', approval: true, title: 'A session asks for a tool permission' });
  });

  it('keeps each count on its own state: a question mark without approval, a plain approval, and running', () => {
    expect(summaryMark({ needs: 1, approvals: 0, failed: 0, running: 0 })).toEqual({
      state: 'needs', approval: false, title: 'A session waits for your answer',
    });
    expect(summaryMark({ needs: 2, approvals: 1, failed: 3, running: 4 })).toEqual({
      state: 'needs', approval: true, title: 'A session asks for a tool permission',
    });
    expect(summaryMark({ needs: 0, approvals: 0, failed: 1, running: 2 })).toEqual({
      state: 'failed', approval: false, title: 'A session failed or was interrupted',
    });
    expect(summaryMark({ needs: 0, approvals: 0, failed: 0, running: 2 })).toEqual({
      state: 'running', approval: false, title: 'A session is working',
    });
    expect(summaryMark({ needs: 0, approvals: 0, failed: 0, running: 0 })).toBeNull();
  });
});
