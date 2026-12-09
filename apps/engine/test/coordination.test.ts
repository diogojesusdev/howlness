import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary, TimelineItem } from '@howlness/protocol';
import {
  archiveRefusal,
  childReport,
  COORDINATION_LIMIT,
  CoordinationLimits,
  CoordinatorReports,
  MAX_TURN_ARCHIVES,
  MAX_TURN_RENAMES,
  messageRefusal,
  renameRefusal,
  SECOND_START,
  TOO_MANY_ARCHIVES,
  TOO_MANY_MESSAGES,
  TOO_MANY_RENAMES,
  type CoordinatedSession,
} from '../src/coordination.js';
import { reportContribution } from '../src/features/openspec/tools.js';

const NOW = '2026-12-09T00:00:00.000Z';

const summary = (over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 's1', scopeId: 'scope', title: 'Session', kind: 'work', state: 'idle', createdAt: NOW, updatedAt: NOW, cwd: '/x', costUsd: 0, tokens: 0, ...over,
});

const target = (over: Partial<CoordinatedSession> = {}): CoordinatedSession => ({
  id: 't1', scopeId: 'scope', kind: 'work', archivedAt: null, running: false, waitingOn: null, ...over,
});

describe('coordination limits (MAI askServer.js)', () => {
  it('starts one session per turn for a coordinator, and any number below the request cap for others', () => {
    const limits = new CoordinationLimits();
    limits.begin('o', true);
    expect(limits.claim('o', 'start', { oneStartPerTurn: true })).toBeNull();
    expect(limits.claim('o', 'start', { oneStartPerTurn: true })).toBe(SECOND_START);
    limits.begin('w', true);
    expect(limits.claim('w', 'start')).toBeNull();
    expect(limits.claim('w', 'start')).toBeNull();
  });

  it('caps sessions started or messaged per user message, across turns the app started', () => {
    const limits = new CoordinationLimits();
    limits.begin('o', true);
    expect(limits.claim('o', 'start', { oneStartPerTurn: true })).toBeNull();
    // A child's report starts the next turn: per-turn counters reset, the request's do not.
    limits.begin('o', false);
    expect(limits.claim('o', 'message')).toBeNull();
    expect(limits.claim('o', 'stage')).toBeNull();
    limits.begin('o', false);
    expect(limits.claim('o', 'start', { oneStartPerTurn: true })).toBe(COORDINATION_LIMIT);
    expect(limits.claim('o', 'message')).toBe(COORDINATION_LIMIT);
    expect(COORDINATION_LIMIT).toContain('their next message continues with a fresh limit');
    // The user's next message starts over.
    limits.begin('o', true);
    expect(limits.claim('o', 'start', { oneStartPerTurn: true })).toBeNull();
  });

  it('caps messages, renames and archives per turn, and gives room back on release', () => {
    const limits = new CoordinationLimits();
    limits.begin('o', true);
    // Released claims do not count.
    for (let index = 0; index < 5; index += 1) {
      expect(limits.claim('o', 'message')).toBeNull();
      limits.release('o', 'message');
    }
    limits.begin('q', true);
    expect(limits.claim('q', 'message')).toBeNull();
    expect(limits.claim('q', 'message')).toBeNull();
    expect(limits.claim('q', 'message')).toBeNull();
    expect(limits.claim('q', 'message')).toBe(TOO_MANY_MESSAGES);

    for (let index = 0; index < MAX_TURN_RENAMES; index += 1) expect(limits.claim('q', 'rename')).toBeNull();
    expect(limits.claim('q', 'rename')).toBe(TOO_MANY_RENAMES);
    expect(limits.claim('q', 'archive', { count: MAX_TURN_ARCHIVES - 1 })).toBeNull();
    expect(limits.claim('q', 'archive', { count: 2 })).toBe(TOO_MANY_ARCHIVES);
    limits.release('q', 'archive', 3);
    expect(limits.claim('q', 'archive', { count: 4 })).toBeNull();
    limits.begin('q', false);
    expect(limits.claim('q', 'rename')).toBeNull();
  });
});

describe('who may be messaged, renamed or archived', () => {
  const me = { id: 'o', scopeId: 'scope' };

  it('never messages a session that waits for the user or works, nor one of another scope', () => {
    expect(messageRefusal(me, target())).toBeNull();
    expect(messageRefusal(me, target({ waitingOn: 'Which approach?' })))
      .toBe('that session waits for the user\'s answer to "Which approach?". Only the user answers it: tell them to answer it in that session');
    expect(messageRefusal(me, target({ running: true }))).toMatch(/^that session is working right now\. Wait for its result/);
    expect(messageRefusal(me, target({ scopeId: 'other' }))).toBe('no session with this id belongs to this repo or folder');
    expect(messageRefusal(me, null)).toBe('no session with this id belongs to this repo or folder');
    expect(messageRefusal(me, target({ id: 'o' }))).toBe('that is this session; just answer here');
    expect(messageRefusal(me, target({ archivedAt: NOW }))).toMatch(/archived/);
  });

  it('never archives a running or waiting session or itself; renames any of its scope but itself', () => {
    expect(archiveRefusal(me, target())).toBeNull();
    expect(archiveRefusal(me, target({ running: true }))).toBe('it is working right now');
    expect(archiveRefusal(me, target({ waitingOn: 'q' }))).toBe('it waits for the user\'s answer');
    expect(archiveRefusal(me, target({ id: 'o' }))).toBe('that is this session');
    expect(renameRefusal(me, target({ running: true }))).toBeNull();
    expect(renameRefusal(me, target({ scopeId: 'other' }))).toMatch(/no session/);
  });
});

describe('child-finished reports', () => {
  afterEach(() => vi.useRealTimers());

  it('writes the generic report, and the OpenSpec one through its contribution', () => {
    const child = summary({ id: 'c1', title: 'Fix the parser' });
    expect(childReport({ child, reason: 'done', last: 'Done.\nAll tests pass.' }))
      .toBe('howlness: The session "Fix the parser" (`c1`) finished its turn.\n\nIts last message:\n> Done.\n> All tests pass.');
    expect(childReport({ child: { ...child, hasQuestions: true }, reason: 'done', last: '' }))
      .toBe('howlness: The session "Fix the parser" (`c1`) stopped and waits for the user\'s answer.\n\nIts last message:\n> (it wrote no final message)');
    expect(childReport({ child, reason: 'aborted', last: 'x' })).toContain('was stopped by the user.');
    expect(childReport({ child, reason: 'error', error: 'boom', last: '' })).toContain('failed: boom.');

    const tagged = summary({ id: 'cr1', title: 'Code review: pass 1', openspec: { change: 'harden-auth', stage: 'Code review' } });
    expect(reportContribution(summary(), 'DIGEST')).toBeNull();
    expect(childReport({ child: tagged, reason: 'done', last: 'Found 2 issues.', ...reportContribution(tagged, 'DIGEST') }))
      .toBe('howlness: The Code review session "Code review: pass 1" (`cr1`) of change harden-auth finished its turn.\n\nIts last message:\n> Found 2 issues.\n\nDIGEST');
  });

  function setup() {
    type Rec = { id: string; scopeId: string; kind: SessionSummary['kind']; launchedBy?: string | null; archivedAt?: string | null };
    const records = new Map<string, Rec>([
      ['orch', { id: 'orch', scopeId: 'scope', kind: 'orchestrator' }],
      ['work', { id: 'work', scopeId: 'scope', kind: 'work' }],
      ['gone', { id: 'gone', scopeId: 'scope', kind: 'orchestrator', archivedAt: NOW }],
      ['launched', { id: 'launched', scopeId: 'scope', kind: 'work', launchedBy: 'orch' }],
      ['byWork', { id: 'byWork', scopeId: 'scope', kind: 'work', launchedBy: 'work' }],
      ['byGone', { id: 'byGone', scopeId: 'scope', kind: 'work', launchedBy: 'gone' }],
      ['plain', { id: 'plain', scopeId: 'scope', kind: 'work' }],
    ]);
    const items = new Map<string, TimelineItem[]>();
    const sent: Array<{ to: string; text: string }> = [];
    const reports = new CoordinatorReports({
      record: (id) => records.get(id) ?? null,
      summary: (id) => (records.has(id) ? summary({ ...records.get(id)!, title: `Title ${id}` }) : null),
      items: (id) => items.get(id) ?? [],
      send: async (to, text) => { sent.push({ to, text }); },
      delayMs: 10,
    });
    return { reports, items, sent };
  }

  it('reports to the orchestrator that launched the session, every turn, and to one that messaged it, once', () => {
    const { reports } = setup();
    expect(reports.coordinatorsOf('launched')).toEqual(['orch']);
    expect(reports.coordinatorsOf('launched')).toEqual(['orch']);
    // A work session that started or messaged a session is not told (it is not an orchestrator), nor an archived orchestrator.
    expect(reports.coordinatorsOf('byWork')).toEqual([]);
    expect(reports.coordinatorsOf('byGone')).toEqual([]);
    reports.asked('plain', 'work');
    expect(reports.coordinatorsOf('plain')).toEqual([]);
    reports.asked('plain', 'orch');
    expect(reports.coordinatorsOf('plain')).toEqual(['orch']);
    expect(reports.coordinatorsOf('plain')).toEqual([]);
    reports.asked('plain', 'orch');
    reports.unask('plain', 'orch');
    expect(reports.coordinatorsOf('plain')).toEqual([]);
    // Launched and messaged by the same orchestrator: one report.
    reports.asked('launched', 'orch');
    expect(reports.coordinatorsOf('launched')).toEqual(['orch']);
  });

  it('sends the ended turn\'s last message, with what contributors add', async () => {
    vi.useFakeTimers();
    const { reports, items, sent } = setup();
    reports.addContributor(({ child, coordinator }) => ({ context: `for ${coordinator.id}`, extra: `EXTRA ${child.id}` }));
    items.set('launched', [
      { kind: 'user', id: 'u1', at: NOW, text: 'Do it', from: 'orchestrator' },
      { kind: 'assistant', id: 'a1', at: NOW, text: 'It is done.' },
    ]);
    reports.ended('launched', 'done', null);
    // A queued message starts the next turn before the report is written: its text is not the result.
    items.get('launched')!.push({ kind: 'user', id: 'u2', at: NOW, text: 'next' }, { kind: 'assistant', id: 'a2', at: NOW, text: 'Other turn' });
    await vi.advanceTimersByTimeAsync(20);
    expect(sent).toEqual([{
      to: 'orch',
      text: 'howlness: The session "Title launched" (`launched`) for orch finished its turn.\n\nIts last message:\n> It is done.\n\nEXTRA launched',
    }]);
    reports.ended('plain', 'done', null);
    await vi.advanceTimersByTimeAsync(20);
    expect(sent).toHaveLength(1);
  });
});
