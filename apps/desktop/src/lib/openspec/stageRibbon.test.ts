import { describe, expect, it } from 'vitest';
import type { ChangeSummary, SessionSummary } from '@howlness/protocol';
import { ribbonLabel, ribbonSegments } from './stageRibbon';

const change = (over: Partial<Pick<ChangeSummary, 'stepIndex' | 'archived' | 'tasks'>> = {}) => ({
  stepIndex: 0, archived: false, tasks: null, ...over,
});
const session = (stage: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: `s-${stage}`, scopeId: 'scope', title: stage, kind: 'work', state: 'idle',
  createdAt: '2026-12-09T10:00:00.000Z', updatedAt: '2026-12-09T10:00:00.000Z', cwd: '/x',
  costUsd: 0, tokens: 0, openspec: { change: 'harden-auth', stage }, ...over,
} as SessionSummary);

const states = (segments: ReturnType<typeof ribbonSegments>) => Object.fromEntries(segments.map((segment) => [segment.name, segment.state]));

describe('stage ribbon', () => {
  it('marks Propose current until the change reaches Apply', () => {
    expect(states(ribbonSegments(change()))).toEqual({ Propose: 'current', Apply: 'todo', Sync: 'todo', Archive: 'todo' });
  });

  it('marks Apply current while its tasks are still open', () => {
    expect(states(ribbonSegments(change({ stepIndex: 1, tasks: { done: 3, total: 7 } }))))
      .toEqual({ Propose: 'done', Apply: 'current', Sync: 'todo', Archive: 'todo' });
  });

  it('moves on to Sync when Apply finished and no Sync session finished yet', () => {
    expect(states(ribbonSegments(change({ stepIndex: 1, tasks: { done: 7, total: 7 } }))))
      .toEqual({ Propose: 'done', Apply: 'done', Sync: 'current', Archive: 'todo' });
  });

  it('stays on Apply while every task is ticked but the change is not verified yet', () => {
    const ticked = { stepIndex: 1, tasks: { done: 7, total: 7 } };
    expect(states(ribbonSegments({ ...change(ticked), label: 'Ready to verify' })))
      .toEqual({ Propose: 'done', Apply: 'current', Sync: 'todo', Archive: 'todo' });
    expect(states(ribbonSegments({ ...change(ticked), label: 'Verifying' })))
      .toEqual({ Propose: 'done', Apply: 'done', Sync: 'current', Archive: 'todo' });
  });

  it('counts a finished Sync session and leaves Archive as the one stage left, but not a running one', () => {
    const done = change({ stepIndex: 1, tasks: { done: 7, total: 7 } });
    expect(states(ribbonSegments(done, [session('Sync', { state: 'error' })])))
      .toEqual({ Propose: 'done', Apply: 'done', Sync: 'current', Archive: 'todo' });
    expect(states(ribbonSegments(done, [session('Sync')])))
      .toEqual({ Propose: 'done', Apply: 'done', Sync: 'done', Archive: 'current' });
    expect(states(ribbonSegments(done, [session('Sync', { state: 'running' })])))
      .toEqual({ Propose: 'done', Apply: 'done', Sync: 'current', Archive: 'todo' });
  });

  it('fills every stage of an archived change', () => {
    expect(states(ribbonSegments(change({ archived: true, stepIndex: 2 }))))
      .toEqual({ Propose: 'done', Apply: 'done', Sync: 'done', Archive: 'done' });
  });

  it('summarises the segments in words for its accessible name and tooltips', () => {
    const segments = ribbonSegments(change({ stepIndex: 1, tasks: { done: 2, total: 4 } }));
    expect(ribbonLabel(segments)).toBe('Propose done, Apply in progress, Sync not started, Archive not started');
  });
});
