import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { isOrchestrator, launchedLine, launchedSessions, launchedState, nestLaunched, parentOf, waitingFor } from './orchestration';

const at = (minute: number) => `2026-12-09T10:${String(minute).padStart(2, '0')}:00.000Z`;

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: at(0), updatedAt: at(0), cwd: '/x', costUsd: 0, tokens: 0, ...over,
});

const orchestrator = session('orch', { kind: 'orchestrator', requestAt: at(30) });

describe('launched sessions (MAI orchestratedSessions)', () => {
  const list = [
    orchestrator,
    session('old', { launchedBy: 'orch', createdAt: at(10), lastResult: 'Old work done.' }),
    session('fresh', { launchedBy: 'orch', createdAt: at(31), lastResult: 'All tests pass.', updatedAt: at(40) }),
    session('busy', { launchedBy: 'orch', createdAt: at(5), state: 'running' }),
    session('asks', { messagedBy: 'orch', messagedAt: at(32), state: 'running', hasQuestions: true }),
    session('failed', { messagedBy: 'orch', messagedAt: at(35), state: 'error' }),
    session('mine', { createdAt: at(33) }),
    session('archived', { launchedBy: 'orch', createdAt: at(34), archivedAt: at(36) }),
    session('sub', { launchedBy: 'orch', parentId: 'fresh', createdAt: at(34) }),
  ];

  it('shows what it waits for plus what finished since the user\'s last request, needs-you first', () => {
    expect(launchedSessions(orchestrator, list).map((item) => item.id)).toEqual(['asks', 'busy', 'failed', 'fresh']);
    expect(launchedSessions(orchestrator, list, { all: true }).map((item) => item.id)).toEqual(['asks', 'busy', 'failed', 'fresh', 'old']);
    expect(waitingFor(orchestrator, list).map((item) => item.id)).toEqual(['asks', 'busy']);
  });

  it('says how each one stands, with the last result once finished', () => {
    expect(launchedState(list[4]!)).toBe('needs');
    expect(launchedLine(list[4]!)).toEqual({ text: 'Waiting for your answer', tone: 'amber' });
    expect(launchedLine(list[3]!)).toEqual({ text: 'Working…', tone: 'green' });
    expect(launchedLine(list[5]!).tone).toBe('red');
    expect(launchedLine(list[2]!)).toEqual({ text: 'Finished · “All tests pass.”', tone: '' });
    expect(launchedLine(session('x')).text).toBe('Idle');
  });

  it('nests the sessions an orchestrator started under it in the rail', () => {
    const rail = [orchestrator, session('a'), session('child', { launchedBy: 'orch' }), session('b', { messagedBy: 'orch' }), session('byWork', { launchedBy: 'a' })];
    expect(nestLaunched(rail).map(({ session: item, nested }) => `${item.id}${nested ? '>' : ''}`)).toEqual(['orch', 'child>', 'a', 'b', 'byWork']);
    // A launcher that is not in the list leaves its sessions where they are.
    expect(nestLaunched(rail.slice(1)).every((row) => !row.nested)).toBe(true);
  });
});

describe('isOrchestrator', () => {
  it('is true for the orchestrator kind and for the Orchestrator preset', () => {
    expect(isOrchestrator(orchestrator)).toBe(true);
    expect(isOrchestrator(session('p', { presetId: 'orchestrator' }))).toBe(true);
    expect(isOrchestrator(session('w', { presetId: 'default' }))).toBe(false);
  });
});

describe('parentOf (Back to orchestrator)', () => {
  const byPreset = session('lead', { presetId: 'orchestrator' });
  const work = session('work');
  const all = [orchestrator, byPreset, work];

  it('finds the orchestrator that started the session', () => {
    expect(parentOf(session('c', { launchedBy: 'orch' }), all)).toEqual({ session: orchestrator, orchestrator: true });
    expect(parentOf(session('c', { launchedBy: 'lead' }), all)).toEqual({ session: byPreset, orchestrator: true });
  });

  it('names a plain session that started it as not an orchestrator', () => {
    expect(parentOf(session('c', { launchedBy: 'work' }), all)).toEqual({ session: work, orchestrator: false });
  });

  it('falls back to the orchestrator that messaged it', () => {
    expect(parentOf(session('c', { messagedBy: 'orch' }), all)?.session.id).toBe('orch');
    expect(parentOf(session('c', { launchedBy: 'gone', messagedBy: 'orch' }), all)?.session.id).toBe('orch');
  });

  it('is null with no parent, a missing one, or itself', () => {
    expect(parentOf(session('c'), all)).toBeNull();
    expect(parentOf(session('c', { launchedBy: 'gone' }), all)).toBeNull();
    expect(parentOf(session('orch', { launchedBy: 'orch' }), [session('orch', { launchedBy: 'orch' })])).toBeNull();
  });
});

it('nests the sessions a preset orchestrator started under it', () => {
  const lead = session('lead', { presetId: 'orchestrator' });
  const rows = nestLaunched([lead, session('a'), session('child', { launchedBy: 'lead' })]);
  expect(rows.map((row) => [row.session.id, row.nested])).toEqual([['lead', false], ['child', true], ['a', false]]);
});
