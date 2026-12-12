import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { byAttention, cardLine, defaultTitle, iterationLabels, rowInfo } from './sessionList';
import { isJobStage, ordinal, stageClass, stageIcon } from './stageStyle';

const at = (minute: number) => `2026-12-09T10:${String(minute).padStart(2, '0')}:00.000Z`;

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: at(0), updatedAt: at(1), lastTurnEndedAt: at(1), cwd: '/x', costUsd: 0, tokens: 0,
  openspec: { change: 'c1', stage: 'Apply' }, ...over,
});

describe('stage tags', () => {
  it('derives MAI\'s colour class, icon and job rule from the stage name', () => {
    expect(stageClass('Code review')).toBe('stage-code-review');
    expect(stageClass('Apply')).toBe('stage-apply');
    expect(stageIcon('Code quality')).toBe('✨');
    expect(stageIcon('Apply')).toBeNull();
    expect(['Open PR', 'Code review', 'Code quality', 'SonarQube', 'Local env'].every(isJobStage)).toBe(true);
    expect(isJobStage('Apply')).toBe(false);
    expect(isJobStage(null)).toBe(false);
  });

  it('writes ordinals the way MAI does', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
  });
});

describe('iteration labels', () => {
  const titled = (id: string, stage: string, minute: number, over: Partial<SessionSummary> = {}) =>
    session(id, { title: `${stage} · c1`, openspec: { change: 'c1', stage }, createdAt: at(minute), ...over });

  it('counts the sessions that still have their default title, per change and stage, oldest first', () => {
    const labels = iterationLabels([
      titled('apply-2', 'Apply', 20),
      titled('apply-1', 'Apply', 10),
      titled('review-1', 'Review', 15),
      session('other-change', { title: 'Apply · c2', openspec: { change: 'c2', stage: 'Apply' }, createdAt: at(5) }),
    ]);
    expect(labels.get('apply-1')).toBe('1st Iteration');
    expect(labels.get('apply-2')).toBe('2nd Iteration');
    expect(labels.get('review-1')).toBe('1st Iteration');
    expect(labels.get('other-change')).toBe('1st Iteration');
  });

  it('counts archived sessions so a number never moves, and leaves named, orchestrator and untagged ones out', () => {
    const labels = iterationLabels([
      titled('gone', 'Apply', 10, { archivedAt: at(30) }),
      titled('live', 'Apply', 20),
      titled('named', 'Apply', 15, { title: 'Fix the login tests' }),
      session('orch', { kind: 'orchestrator', title: 'Orchestrator · c1', openspec: { change: 'c1', stage: null } }),
      session('plain', { openspec: null }),
      titled('child', 'Apply', 12, { parentId: 'live' }),
    ]);
    expect(labels.get('gone')).toBe('1st Iteration');
    expect(labels.get('live')).toBe('2nd Iteration');
    expect([...labels.keys()].sort()).toEqual(['gone', 'live']);
  });

  it('knows the default title the engine gives a stage session', () => {
    expect(defaultTitle(session('x', { openspec: { change: 'c1', stage: 'Code review' } }))).toBe('Code review · c1');
    expect(defaultTitle(session('x', { openspec: { change: 'c1', stage: null } }))).toBeNull();
    expect(defaultTitle(session('x', { openspec: null }))).toBeNull();
  });
});

describe('ordering and the line under the name', () => {
  it('lists what needs you first, then running, failed and idle, newest first inside each', () => {
    const list = [
      session('idle-old', { lastTurnEndedAt: at(5) }),
      session('idle-new', { lastTurnEndedAt: at(9) }),
      session('failed', { state: 'error', lastTurnEndedAt: at(7) }),
      session('running', { state: 'running', updatedAt: at(8), lastTurnEndedAt: null }),
      session('asks', { state: 'running', hasQuestions: true, updatedAt: at(3), lastTurnEndedAt: null }),
    ];
    expect(byAttention(list).map((item) => item.id)).toEqual(['asks', 'running', 'failed', 'idle-new', 'idle-old']);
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

  it('shows an orchestrator that waits for the sessions it started as orchestrating, with a running dot', () => {
    const orchestrator = session('orch', { kind: 'orchestrator', openspec: { change: 'c1', stage: null } });
    const child = session('child', { state: 'running', launchedBy: 'orch', openspec: { change: 'c1', stage: 'Code review' } });
    const all = [orchestrator, child];
    expect(cardLine(orchestrator, all)).toEqual({ text: 'Orchestrating… Code review', tone: 'green' });
    expect(rowInfo(orchestrator, { labels: new Map(), all }).dot).toBe('running');
    // Alone, it is only as busy as any finished session: a check, not a pulse.
    expect(rowInfo(session('lone', { kind: 'orchestrator', openspec: { change: 'c1', stage: null } }), { labels: new Map(), all: [] }).dot).toBe('done');
  });
});

describe('the card of a session', () => {
  const context = (labels: Array<[string, string]> = []) => ({ labels: new Map(labels), all: [] as SessionSummary[] });

  it('has the stage tag, its iteration as the name, the cost, and is one line for a job stage', () => {
    const info = rowInfo(session('s', { title: 'Code review · c1', openspec: { change: 'c1', stage: 'Code review' }, costUsd: 0.0123 }), context([['s', '2nd Iteration']]));
    expect(info.title).toBe('2nd Iteration');
    expect(info.tag).toEqual({ text: 'Code review', className: 'stage-code-review', icon: '🔍' });
    expect(info.cost).toBe('$0.012');
    expect(info.compact).toBe(true);
  });

  it('shows a session of no stage by its own name, with no tag, and an Apply session as a conversation', () => {
    const plain = rowInfo(session('p', { title: 'Why is login slow?', openspec: { change: 'c1', stage: null } }), context());
    expect(plain.title).toBe('Why is login slow?');
    expect(plain.tag).toBeNull();
    expect(plain.cost).toBeNull();
    expect(plain.compact).toBe(false);
    expect(rowInfo(session('a'), context()).compact).toBe(false);
  });

  it('maps the live state to the status mark, and a finished turn to a check', () => {
    const dot = (over: Partial<SessionSummary>) => rowInfo(session('d', over), context()).dot;
    expect(dot({ state: 'needs' })).toBe('needs');
    expect(dot({ state: 'running' })).toBe('running');
    expect(dot({ state: 'error' })).toBe('failed');
    expect(dot({ state: 'interrupted' })).toBe('failed');
    expect(dot({})).toBe('done');
    // A session that never ran has nothing to finish.
    expect(dot({ lastTurnEndedAt: null })).toBe('');
  });
});
