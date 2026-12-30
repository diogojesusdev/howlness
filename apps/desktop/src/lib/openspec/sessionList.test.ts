import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { byStart, cardLine, pinNormalFirst, rowInfo } from './sessionList';
import { isJobStage, ordinal, stageClass, stageIconName } from './stageStyle';

const at = (minute: number) => `2026-12-09T10:${String(minute).padStart(2, '0')}:00.000Z`;

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: at(0), updatedAt: at(1), lastTurnEndedAt: at(1), cwd: '/x', costUsd: 0, tokens: 0,
  openspec: { change: 'c1', stage: 'Apply' }, ...over,
});

describe('stage tags', () => {
  it('derives the legacy tool\'s colour class, icon and job rule from the stage name', () => {
    expect(stageClass('Code review')).toBe('stage-code-review');
    expect(stageClass('Apply')).toBe('stage-apply');
    expect(stageIconName('Code quality')).toBe('wrench');
    expect(stageIconName('Apply')).toBe('code');
    expect(['Open PR', 'Code review', 'Code quality', 'SonarQube', 'Local env'].every(isJobStage)).toBe(true);
    expect(isJobStage('Apply')).toBe(false);
    expect(isJobStage(null)).toBe(false);
  });

  it('writes ordinals the way the legacy tool does', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
  });
});

describe('ordering and the line under the name', () => {
  it('lists sessions in the order they were started, whatever they are doing now', () => {
    const list = [
      session('first', { createdAt: at(1), state: 'running', updatedAt: at(9) }),
      session('third', { createdAt: at(3), lastTurnEndedAt: at(4) }),
      session('second', { createdAt: at(2), hasQuestions: true, state: 'running' }),
    ];
    expect(byStart(list).map((item) => item.id)).toEqual(['third', 'second', 'first']);
  });

  it('pins sessions that are no stage above the stage sessions, each part newest first', () => {
    const list = [
      session('apply', { createdAt: at(5) }),
      session('old-task', { createdAt: at(1), openspec: { change: 'c1', stage: null } }),
      session('review', { createdAt: at(2), openspec: { change: 'c1', stage: 'Code review' } }),
      session('new-task', { createdAt: at(3), openspec: { change: 'c1', stage: null } }),
      session('untagged', { createdAt: at(4), openspec: undefined }),
    ];
    expect(pinNormalFirst(list).map((item) => item.id)).toEqual(['untagged', 'new-task', 'old-task', 'apply', 'review']);
  });

  it('says what a session does now, how it ended, or that it is idle on a branch', () => {
    const all: SessionSummary[] = [];
    expect(cardLine(session('a', { state: 'needs' }), all)).toEqual({ text: 'Waiting for your answer', tone: 'amber' });
    expect(cardLine(session('a', { state: 'running', hasQuestions: true }), all).tone).toBe('amber');
    expect(cardLine(session('a', { state: 'running' }), all)).toEqual({ text: 'Working…', tone: 'green' });
    expect(cardLine(session('a', { state: 'error' }), all)).toEqual({ text: 'Failed · see the session', tone: 'red' });
    expect(cardLine(session('a', { state: 'interrupted' }), all)).toEqual({ text: 'Stopped', tone: 'red' });
    expect(cardLine(session('a', { lastResult: 'All tests pass.' }), all)).toEqual({ text: '“All tests pass.”', tone: '' });
    expect(cardLine(session('a', { branch: 'feat/x' }), all)).toEqual({ text: 'Idle · feat/x', tone: '' });
    expect(cardLine(session('a'), all)).toEqual({ text: 'Idle', tone: '' });
  });

  it('says what a turn held by wait_for_session waits for, instead of working or orchestrating', () => {
    const workspaceMaster = session('orch', {
      kind: 'workspace-master', state: 'running', openspec: { change: 'c1', stage: null },
      waiting: { sessionId: 'dev', title: 'Developer', until: 'idle', reason: 'the landing status it must report', since: at(2) },
    });
    const dev = session('dev', { state: 'running', launchedBy: 'orch', openspec: { change: 'c1', stage: 'Apply' } });
    const all = [workspaceMaster, dev];
    // The wait is the reason it holds the turn: it reads better than "Orchestrating… Apply", and it is muted.
    expect(cardLine(workspaceMaster, all)).toEqual({ text: 'Waiting on Developer — the landing status it must report', tone: '' });
    expect(cardLine(session('a', { state: 'running', waiting: { sessionId: 'x', title: 'x', until: 'turn_end', since: at(2) } }), all))
      .toEqual({ text: 'Waiting on x', tone: '' });
  });

  it('shows a Workspace Master that waits for the sessions it started as orchestrating, with a running dot', () => {
    const workspaceMaster = session('orch', { kind: 'workspace-master', openspec: { change: 'c1', stage: null } });
    const child = session('child', { state: 'running', launchedBy: 'orch', openspec: { change: 'c1', stage: 'Code review' } });
    const all = [workspaceMaster, child];
    expect(cardLine(workspaceMaster, all)).toEqual({ text: 'Orchestrating… Code review', tone: 'green' });
    expect(rowInfo(workspaceMaster, { all }).dot).toBe('running');
    // Alone, it is only as busy as any finished session: a check, not a pulse.
    expect(rowInfo(session('lone', { kind: 'workspace-master', openspec: { change: 'c1', stage: null } }), { all: [] }).dot).toBe('done');
  });
});

describe('the card of a session', () => {
  const context = { all: [] as SessionSummary[] };

  it('has the stage tag without a separate title, plus the cost of the job stage', () => {
    const info = rowInfo(session('s', { title: 'Code review · c1', openspec: { change: 'c1', stage: 'Code review' }, costUsd: 0.0123 }), context);
    expect(info.title).toBeUndefined();
    expect(info.tag).toEqual({ text: 'Code review', className: 'stage-code-review', icon: 'scan-search' });
    expect(info.cost).toBe('$0.012');
    expect(rowInfo(session('copilot', { costUsd: 0, credits: 3 }), context).cost).toBe('$0.030');
    expect(info.compact).toBe(true);
  });

  it('shows a session of no stage by its own name, with no tag, and an Apply session as a conversation', () => {
    const plain = rowInfo(session('p', { title: 'Why is login slow?', openspec: { change: 'c1', stage: null } }), context);
    expect(plain.title).toBe('Why is login slow?');
    expect(plain.tag).toBeNull();
    expect(plain.cost).toBeNull();
    expect(plain.compact).toBe(false);
    expect(rowInfo(session('a'), context).compact).toBe(false);
  });

  it('maps the live state to the status mark, and a finished turn to a check', () => {
    const dot = (over: Partial<SessionSummary>) => rowInfo(session('d', over), context).dot;
    expect(dot({ state: 'needs' })).toBe('needs');
    expect(dot({ state: 'running' })).toBe('running');
    expect(dot({ state: 'error' })).toBe('failed');
    expect(dot({ state: 'interrupted' })).toBe('failed');
    expect(dot({})).toBe('done');
    // A session that never ran has nothing to finish.
    expect(dot({ lastTurnEndedAt: null })).toBe('');
  });
});
