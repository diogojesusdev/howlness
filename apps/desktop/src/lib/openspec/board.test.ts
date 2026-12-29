import { describe, expect, it } from 'vitest';
import type { ChangeDetail, ChangeSummary, SessionSummary, StageNext } from '@howlness/protocol';
import { boardGroups, boardRow, eachLimited } from './board';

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

describe('a row of All changes', () => {
  it('calls for the user when the app lost a turn, but not when somebody stopped it', () => {
    const cut = session('Apply', { state: 'interrupted', lastTurnEndedAt: null });
    expect(boardRow(summary('a'), detail({}), [cut])).toMatchObject({ group: 'needs', tone: 'error', line: 'Apply was cut off: resume it' });
    expect(boardRow(summary('a'), detail({}), [{ ...cut, stoppedBy: 'user' }]).group).toBe('ready');
  });

  it('puts a question before a running session, and names the session that asks', () => {
    const row = boardRow(summary('a'), detail({}), [session('Code review', { state: 'running' }), session('Apply', { state: 'running', hasQuestions: true })]);
    expect(row).toMatchObject({ group: 'needs', tone: 'needs', line: 'Apply asks you a question', tasks: '5/9' });
    expect(row.session?.id).toBe('s-Apply');
    expect(row.live).toHaveLength(2);
  });

  it('says when a tool waits to be allowed, and counts the other sessions that ask', () => {
    const row = boardRow(summary('a'), null, [session('Apply', { state: 'needs', awaitsApproval: true }), session('Review', { state: 'needs' })]);
    expect(row.line).toBe('Apply asks to use a tool, and 1 more');
  });

  it('leaves a question for another session to that session', () => {
    const row = boardRow(summary('a'), detail({}), [session('Apply', { state: 'running', hasQuestions: true, questionFor: { sessionId: 'm', title: 'Master' } as never })]);
    expect(row).toMatchObject({ group: 'working', line: 'Apply working' });
  });

  it('calls for the user after a failure only while nothing newer ran, and not after a stop', () => {
    const failed = session('Apply', { state: 'error' });
    expect(boardRow(summary('a'), detail({}), [failed])).toMatchObject({ group: 'needs', tone: 'error', line: 'Apply failed' });
    const later = session('Review', { updatedAt: '2026-12-22T11:00:00.000Z' });
    expect(boardRow(summary('a'), detail({}), [failed, later]).group).toBe('ready');
    expect(boardRow(summary('a'), detail({}), [session('Apply', { state: 'interrupted', stoppedBy: 'user' })]).group).toBe('ready');
    expect(boardRow(summary('a'), detail({}), [session('Apply', { state: 'error', archivedAt: '2026-12-22T12:00:00.000Z' })]).group).toBe('ready');
  });

  it('keeps a failed stage in sight when only the Change Master spoke after it', () => {
    const lead = session(null, { updatedAt: '2026-12-22T11:00:00.000Z' });
    expect(boardRow(summary('a'), detail({}), [session('Apply', { state: 'error' }), lead]).line).toBe('Apply failed');
  });

  it('names the Change Master and every stage that works', () => {
    expect(boardRow(summary('a'), null, [session(null, { state: 'running' }), session('Apply', { state: 'running' })]).line).toBe('Change Master, Apply working');
  });

  it('says what comes next, why it cannot start yet, or that it is still read', () => {
    expect(boardRow(summary('a'), detail({}), [])).toMatchObject({ group: 'ready', line: 'Apply the remaining 4 tasks' });
    expect(boardRow(summary('a'), detail({ text: 'Run code checks', checks: ['Code Review', 'SonarQube'] }), []).line).toBe('Run code checks: Code Review, SonarQube');
    expect(boardRow(summary('a'), detail({ enabled: false, waitText: 'pick its code repos' }), [])).toMatchObject({ group: 'waiting', line: 'Apply the remaining 4 tasks: pick its code repos' });
    expect(boardRow(summary('a'), null, [])).toMatchObject({ group: 'reading', line: 'Applying' });
  });

  it('marks a plan its review sent back', () => {
    const back = { ...detail({ name: 'Review', text: 'Fix the review findings' }), review: { verdict: 'REVISE', changesApplied: 'n/a', passed: false } } as ChangeDetail;
    expect(boardRow(summary('a'), back, [])).toMatchObject({ group: 'ready', tone: 'needs', line: 'Fix the review findings' });
  });

  it('reports a failed progress read without offering a stale next step', () => {
    expect(boardRow(summary('a'), null, [], 'Connection failed')).toMatchObject({
      group: 'waiting', line: 'Could not read progress: Connection failed', tone: 'error', next: null,
    });
  });

  it('shows a task count only while tasks are open', () => {
    expect(boardRow(summary('a', { tasks: { done: 9, total: 9 } }), null, []).tasks).toBe('');
    expect(boardRow(summary('a', { tasks: null }), null, []).tasks).toBe('');
  });
});

describe('the groups of All changes', () => {
  it('list what needs the user first, keep the order inside a group and leave empty groups out', () => {
    const rows = [
      boardRow(summary('a'), detail({}), []),
      boardRow(summary('b'), detail({}), [session('Apply', { state: 'needs' })]),
      boardRow(summary('c'), detail({}), []),
    ];
    expect(boardGroups(rows).map((group) => [group.id, group.rows.map((row) => row.id)])).toEqual([['needs', ['b']], ['ready', ['a', 'c']]]);
  });
});

describe('reading many changes', () => {
  it('reads every one, never more than the width at once', async () => {
    let now = 0;
    let most = 0;
    const seen: number[] = [];
    await eachLimited([1, 2, 3, 4, 5], 2, async (item) => {
      most = Math.max(most, ++now);
      await new Promise((resolve) => setTimeout(resolve, 1));
      now -= 1;
      seen.push(item);
    });
    expect(seen.sort()).toEqual([1, 2, 3, 4, 5]);
    expect(most).toBe(2);
  });
});
