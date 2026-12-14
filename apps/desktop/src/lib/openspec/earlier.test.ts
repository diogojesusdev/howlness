import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { earlierSessions } from './earlier';

const at = (minute: number) => `2026-12-09T10:${String(minute).padStart(2, '0')}:00.000Z`;
const now = Date.parse(at(59));

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: at(0), updatedAt: at(1), lastTurnEndedAt: at(1), cwd: '/x', costUsd: 0, tokens: 0,
  openspec: { change: 'c1', stage: 'Apply' }, ...over,
});

const ids = (list: SessionSummary[]) => list.map((item) => item.id);

describe('earlier sessions (MAI splitSessions)', () => {
  const master = session('orch', { kind: 'orchestrator', openspec: { change: 'c1', stage: null }, requestAt: at(30), lastTurnEndedAt: null });

  it('with a change master, keeps pending work, the open session and the last request, and puts the rest away', () => {
    const list = [
      master,
      session('old', { launchedBy: 'orch', createdAt: at(10), lastTurnEndedAt: at(12) }),
      session('fresh', { launchedBy: 'orch', createdAt: at(31), lastTurnEndedAt: at(40) }),
      session('busy', { state: 'running' }),
      session('asks', { state: 'running', hasQuestions: true }),
      session('failed', { state: 'error', lastTurnEndedAt: at(5) }),
      session('open', { lastTurnEndedAt: at(6) }),
      session('manual', { lastTurnEndedAt: at(7) }),
      session('draft', { lastTurnEndedAt: null }),
    ];
    expect(ids(earlierSessions(list, { scopeId: 'scope', selectedId: 'open', now }))).toEqual(['old', 'manual']);
  });

  it('never picks leads, sub-agents, temporary, archived or untagged sessions, nor another folder\'s', () => {
    const list = [
      master,
      session('workspace-lead', { kind: 'orchestrator', openspec: null, lastTurnEndedAt: at(5) }),
      session('sub', { parentId: 'old', lastTurnEndedAt: at(5) }),
      session('temp', { kind: 'temporary', lastTurnEndedAt: at(5) }),
      session('gone', { archivedAt: at(8), lastTurnEndedAt: at(5) }),
      session('plain', { openspec: null, lastTurnEndedAt: at(5) }),
      session('elsewhere', { scopeId: 'other', lastTurnEndedAt: at(5) }),
    ];
    expect(earlierSessions(list, { scopeId: 'scope', now })).toEqual([]);
  });

  it('puts away a session that never finished a turn once it has sat for a day, and keeps a fresh one', () => {
    const day = 24 * 60 * 60 * 1000;
    const list = [
      master,
      session('stuck', { lastTurnEndedAt: null, createdAt: new Date(now - 2 * day).toISOString(), updatedAt: new Date(now - 2 * day).toISOString() }),
      session('fresh-draft', { lastTurnEndedAt: null }),
    ];
    expect(ids(earlierSessions(list, { scopeId: 'scope', now }))).toEqual(['stuck']);
  });

  it('never puts away the session of a check stage', () => {
    const list = [
      master,
      session('review', { openspec: { change: 'c1', stage: 'Code review' }, launchedBy: 'orch', createdAt: at(10), lastTurnEndedAt: at(12) }),
      session('sonar', { openspec: { change: 'c1', stage: 'SonarQube' }, createdAt: at(10), lastTurnEndedAt: at(12) }),
      session('apply', { createdAt: at(10), lastTurnEndedAt: at(12) }),
    ];
    const keepStages = new Set(['Code review', 'SonarQube']);
    expect(ids(earlierSessions(list, { scopeId: 'scope', now, keepStages }))).toEqual(['apply']);
  });

  it('without a change master, keeps recent sessions and puts away old or superseded ones', () => {
    const day = 24 * 60 * 60 * 1000;
    const list = [
      session('recent-review', { openspec: { change: 'c1', stage: 'Review' }, lastTurnEndedAt: at(50) }),
      session('first-apply', { lastTurnEndedAt: at(20) }),
      session('second-apply', { lastTurnEndedAt: at(40) }),
      session('stale', { openspec: { change: 'c2', stage: null }, lastTurnEndedAt: new Date(now - 2 * day).toISOString() }),
      session('same-stage-other-change', { openspec: { change: 'c2', stage: 'Apply' }, lastTurnEndedAt: at(10) }),
    ];
    expect(ids(earlierSessions(list, { scopeId: 'scope', now }))).toEqual(['first-apply', 'stale']);
  });
});
