import { describe, expect, it } from 'vitest';
import type { ChangeDetail, ChangeSummary, SessionSummary, StageNext } from '@howlness/protocol';
import { changeRow } from './changeRow';

const summary = (id: string, over: Partial<ChangeSummary> = {}): ChangeSummary => ({
  id, name: id, title: `Title of ${id}`, archived: false, archivedOn: null, path: `openspec/changes/${id}`,
  step: 'Apply', stepIndex: 1, label: 'Applying', tasks: { done: 5, total: 9 }, review: null, modifiedAt: null, ...over,
});
const session = (stage: string | null, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: `s-${stage}`, scopeId: 'scope', title: 'A title', kind: stage ? 'work' : 'workspace-master', state: 'idle', archivedAt: null,
  createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z', lastTurnEndedAt: '2026-12-22T10:00:00.000Z',
  openspec: { change: 'a', stage }, ...over,
} as SessionSummary);
const detail = (next: Partial<StageNext> | null): ChangeDetail => ({
  next: next && { name: 'Apply', text: 'Apply the remaining 4 tasks', enabled: true, waitText: null, ...next },
} as ChangeDetail);

describe('what a change waits for', () => {
  it('calls for the user when the app lost a turn, but not when somebody stopped it', () => {
    const cut = session('Apply', { state: 'interrupted', lastTurnEndedAt: null });
    expect(changeRow(summary('a'), detail({}), [cut])).toMatchObject({ group: 'needs', tone: 'error', line: 'Apply was cut off: resume it' });
    expect(changeRow(summary('a'), detail({}), [{ ...cut, stoppedBy: 'user' }]).group).toBe('ready');
  });

  it('puts a question before a running session, and names the session that asks', () => {
    const row = changeRow(summary('a'), detail({}), [session('Code review', { state: 'running' }), session('Apply', { state: 'running', hasQuestions: true })]);
    expect(row).toMatchObject({ group: 'needs', tone: 'needs', line: 'Apply asks you a question', tasks: '5/9' });
    expect(row.session?.id).toBe('s-Apply');
    expect(row.live).toHaveLength(2);
  });

  it('says when a tool waits to be allowed, and counts the other sessions that ask', () => {
    const row = changeRow(summary('a'), null, [session('Apply', { state: 'needs', awaitsApproval: true }), session('Review', { state: 'needs' })]);
    expect(row.line).toBe('Apply asks to use a tool, and 1 more');
  });

  it('leaves a question for another session to that session', () => {
    const row = changeRow(summary('a'), detail({}), [session('Apply', { state: 'running', hasQuestions: true, questionFor: { sessionId: 'm', title: 'Master' } as never })]);
    expect(row).toMatchObject({ group: 'working', line: 'Apply working' });
  });

  it('calls for the user after a failure only while nothing newer ran, and not after a stop', () => {
    const failed = session('Apply', { state: 'error' });
    expect(changeRow(summary('a'), detail({}), [failed])).toMatchObject({ group: 'needs', tone: 'error', line: 'Apply failed' });
    const later = session('Review', { updatedAt: '2026-12-22T11:00:00.000Z' });
    expect(changeRow(summary('a'), detail({}), [failed, later]).group).toBe('ready');
    expect(changeRow(summary('a'), detail({}), [session('Apply', { state: 'interrupted', stoppedBy: 'user' })]).group).toBe('ready');
    expect(changeRow(summary('a'), detail({}), [session('Apply', { state: 'error', archivedAt: '2026-12-22T12:00:00.000Z' })]).group).toBe('ready');
  });

  it('keeps a failed stage in sight when only the Change Master spoke after it', () => {
    const lead = session(null, { updatedAt: '2026-12-22T11:00:00.000Z' });
    expect(changeRow(summary('a'), detail({}), [session('Apply', { state: 'error' }), lead]).line).toBe('Apply failed');
  });

  it('names the Change Master and every stage that works', () => {
    expect(changeRow(summary('a'), null, [session(null, { state: 'running' }), session('Apply', { state: 'running' })]).line).toBe('Change Master, Apply working');
  });

  it('says what comes next, why it cannot start yet, or that it is still read', () => {
    expect(changeRow(summary('a'), detail({}), [])).toMatchObject({ group: 'ready', line: 'Apply the remaining 4 tasks' });
    expect(changeRow(summary('a'), detail({ text: 'Run code checks', checks: ['Code Review', 'SonarQube'] }), []).line).toBe('Run code checks: Code Review, SonarQube');
    expect(changeRow(summary('a'), detail({ enabled: false, waitText: 'pick its code repos' }), [])).toMatchObject({ group: 'waiting', line: 'Apply the remaining 4 tasks: pick its code repos' });
    expect(changeRow(summary('a'), null, [])).toMatchObject({ group: 'reading', line: 'Applying' });
  });

  it('marks a plan its review sent back', () => {
    const back = { ...detail({ name: 'Review', text: 'Fix the review findings' }), review: { verdict: 'REVISE', changesApplied: 'n/a', passed: false } } as ChangeDetail;
    expect(changeRow(summary('a'), back, [])).toMatchObject({ group: 'ready', tone: 'needs', line: 'Fix the review findings' });
  });

  it('shows a task count only while tasks are open', () => {
    expect(changeRow(summary('a', { tasks: { done: 9, total: 9 } }), null, []).tasks).toBe('');
    expect(changeRow(summary('a', { tasks: null }), null, []).tasks).toBe('');
  });
});
