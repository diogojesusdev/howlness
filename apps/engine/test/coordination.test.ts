import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUIET_REPLY, type SessionSummary, type TimelineItem } from '@howlness/protocol';
import {
  archiveRefusal,
  childReport,
  diagnosticsText,
  isAppNotification,
  lastAssistantText,
  notificationRule,
  configureRefusal,
  LeadLocks,
  leadRole,
  MAX_TURN_CONFIGURES,
  MAX_TURN_WAITS,
  READ_TOTAL_MAX,
  senderNote,
  sessionAnswer,
  parentQuestion,
  sessionIdOf,
  TOO_MANY_CONFIGURES,
  TOO_MANY_WAITS,
  transcriptText,
  WaitGraph,
  COORDINATION_LIMIT,
  CoordinationLimits,
  CoordinatorReports,
  MAX_TURN_ARCHIVES,
  MAX_TURN_RENAMES,
  messageRefusal,
  stopRefusal,
  MAX_COORDINATED_SESSIONS,
  renameRefusal,
  SECOND_START,
  TOO_MANY_ARCHIVES,
  TOO_MANY_MESSAGES,
  TOO_MANY_RENAMES,
  heldFor,
  waitCost,
  waitReport,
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

describe('coordination limits (the legacy tool askServer.js)', () => {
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

  it('messages idle or working sessions in any scope, but not those waiting for an answer', () => {
    expect(messageRefusal(me, target())).toBeNull();
    expect(messageRefusal(me, target({ waitingOn: 'Which approach?' })))
      .toBe('that session waits for the user\'s answer to "Which approach?". Only the user answers it: tell them to answer it in that session');
    expect(messageRefusal(me, target({ running: true }))).toBeNull();
    expect(messageRefusal(me, target({ scopeId: 'other' }))).toBeNull();
    expect(messageRefusal(me, null)).toBe('there is no session with this id');
    expect(messageRefusal(me, target({ id: 'o' }))).toBe('that is this session; just answer here');
    expect(messageRefusal(me, target({ archivedAt: NOW }))).toMatch(/archived/);
  });

  it('stops a working session of its own scope, and refuses itself, idle, temporary and foreign ones', () => {
    expect(stopRefusal(me, target({ running: true }))).toBeNull();
    // A session waiting for an answer is still running a turn: stopping it settles the question.
    expect(stopRefusal(me, target({ running: true, waitingOn: 'q' }))).toBeNull();
    expect(stopRefusal(me, target({ id: 'o', running: true }))).toBe('that is this session; you cannot stop your own turn');
    expect(stopRefusal(me, target())).toBe('it is not running a turn right now, so there is nothing to stop');
    expect(stopRefusal(me, target({ running: true, temporary: true }))).toMatch(/^it is a temporary session/);
    expect(stopRefusal(me, target({ running: true, archivedAt: NOW }))).toMatch(/archived/);
    expect(stopRefusal(me, target({ running: true, scopeId: 'other' }))).toBe('no session with this id belongs to this repo or folder (or its multi-repo workspace)');
    expect(stopRefusal(me, null)).toBe('no session with this id belongs to this repo or folder (or its multi-repo workspace)');
  });

  it('treats every repo of a multi-repo workspace as its own for stop, rename and archive', () => {
    const inGroup = { ...me, workspace: 'g' };
    const there = target({ scopeId: 'other', workspace: 'g', running: true });
    expect(stopRefusal(inGroup, there)).toBeNull();
    expect(renameRefusal(inGroup, there)).toBeNull();
    expect(archiveRefusal(inGroup, { ...there, running: false })).toBeNull();
    // Another workspace, or a repo in none, stays foreign.
    expect(stopRefusal(inGroup, target({ scopeId: 'other', workspace: 'h', running: true }))).toMatch(/^no session with this id/);
    expect(stopRefusal(inGroup, target({ scopeId: 'other', running: true }))).toMatch(/^no session with this id/);
    expect(stopRefusal(me, target({ scopeId: 'other', workspace: null, running: true }))).toMatch(/^no session with this id/);
  });

  it('never archives a running or waiting session or itself; renames any of its scope itself included', () => {
    expect(archiveRefusal(me, target())).toBeNull();
    expect(archiveRefusal(me, target({ running: true }))).toBe('it is working right now');
    expect(archiveRefusal(me, target({ waitingOn: 'q' }))).toBe('it waits for the user\'s answer');
    expect(archiveRefusal(me, target({ waitingOn: 'q', waitingOnSession: { id: 'p1', title: 'Launcher' } }))).toBe('it waits for another session\'s answer');
    expect(archiveRefusal(me, target({ id: 'o' }))).toBe('that is this session');
    expect(archiveRefusal(me, target({ kind: 'workspace-master' }))).toBe('it is the Workspace Master or a Change Master, which are always kept');
    expect(renameRefusal(me, target({ running: true }))).toBeNull();
    expect(renameRefusal(me, target({ id: 'o' }))).toBeNull();
    expect(renameRefusal(me, target({ scopeId: 'other' }))).toMatch(/no session/);
  });

  it('names the session a question was asked of, not the user', () => {
    expect(messageRefusal(me, target({ waitingOn: 'Which branch?', waitingOnSession: { id: 'p1', title: 'Launcher' } })))
      .toBe('that session waits for "Launcher" (p1) to answer "Which branch?". It asked that session instead of the user, so only that session answers it');
  });
});

describe('a launched session asks the session that started it', () => {
  it('tells the parent who asks, what the question is and how to answer it', () => {
    const text = parentQuestion({
      child: { id: 'child-1234', title: 'Child' },
      question: { ref: 'Q-abc123', question: 'Which branch should I work on?', context: 'Two branches touch this file.', choices: ['main', 'feature'] },
    });
    expect(text.startsWith('howlness: The session "Child" (`child-1234`) asks you to decide')).toBe(true);
    expect(text).toContain('Question Q-abc123: Which branch should I work on?');
    expect(text).toContain('Two branches touch this file.');
    expect(text).toContain('Choices: "main" / "feature"');
    expect(text).toContain('Answer it with answer_question (session_id "child-1234")');
    expect(text).toContain('If the decision really belongs to the user');
  });

  it('reads as that session\'s answer in the asking session\'s tool result', () => {
    expect(sessionAnswer({ id: 'p1', title: 'Launcher' }, 'Use main'))
      .toBe('The session "Launcher" (`p1`), which started this session, answered: Use main');
  });
});

describe('the leads: one Workspace Master per workspace, one Change Master per change', () => {
  it('tells them apart by the OpenSpec tag', () => {
    expect(leadRole({ kind: 'workspace-master' })).toBe('workspace-master');
    expect(leadRole({ kind: 'workspace-master', openspec: null })).toBe('workspace-master');
    expect(leadRole({ kind: 'workspace-master', openspec: { change: 'c', stage: null } })).toBe('change master');
    expect(leadRole({ kind: 'workspace-master', openspec: { change: 'c', stage: 'Apply' } })).toBeNull();
    expect(leadRole({ kind: 'work', openspec: { change: 'c', stage: null } })).toBeNull();
  });

  it('shares one creation between callers that ask at the same time, and reuses what exists', async () => {
    const locks = new LeadLocks();
    const found: SessionSummary[] = [];
    let made = 0;
    const make = async () => {
      made += 1;
      await Promise.resolve();
      const created = summary({ id: `lead${made}`, kind: 'workspace-master' });
      found.push(created);
      return created;
    };
    const find = () => found[0] ?? null;
    const [a, b] = await Promise.all([locks.ensure('k', find, make), locks.ensure('k', find, make)]);
    expect(made).toBe(1);
    expect(a.session.id).toBe(b.session.id);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(await locks.ensure('k', find, make)).toEqual({ session: found[0], created: false });
    expect(made).toBe(1);
  });

  it('frees the key when a creation fails, so the next caller can try again', async () => {
    const locks = new LeadLocks();
    await expect(locks.ensure('k', () => null, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    const ok = await locks.ensure('k', () => null, async () => summary({ id: 'lead' }));
    expect(ok).toMatchObject({ created: true, session: { id: 'lead' } });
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
      ['orch', { id: 'orch', scopeId: 'scope', kind: 'workspace-master' }],
      ['work', { id: 'work', scopeId: 'scope', kind: 'work' }],
      ['gone', { id: 'gone', scopeId: 'scope', kind: 'workspace-master', archivedAt: NOW }],
      ['launched', { id: 'launched', scopeId: 'scope', kind: 'work', launchedBy: 'orch' }],
      ['byWork', { id: 'byWork', scopeId: 'scope', kind: 'work', launchedBy: 'work' }],
      ['byGone', { id: 'byGone', scopeId: 'scope', kind: 'work', launchedBy: 'gone' }],
      ['plain', { id: 'plain', scopeId: 'scope', kind: 'work' }],
    ]);
    const items = new Map<string, TimelineItem[]>();
    const sent: Array<{ to: string; text: string; about: string }> = [];
    const reports = new CoordinatorReports({
      record: (id) => records.get(id) ?? null,
      summary: (id) => (records.has(id) ? summary({ ...records.get(id)!, title: `Title ${id}` }) : null),
      items: (id) => items.get(id) ?? [],
      send: async (to, text, about) => { sent.push({ to, text, about }); },
      delayMs: 10,
    });
    return { reports, items, sent };
  }

  it('reports to the Workspace Master that launched the session, every turn, and to any session that subscribed, once', () => {
    const { reports } = setup();
    expect(reports.coordinatorsOf('launched')).toEqual(['orch']);
    expect(reports.coordinatorsOf('launched')).toEqual(['orch']);
    // Launching alone tells only a Workspace Master, and never an archived one.
    expect(reports.coordinatorsOf('byWork')).toEqual([]);
    expect(reports.coordinatorsOf('byGone')).toEqual([]);
    // A work session that asked (notify_me, watch_session) hears the one next turn.
    reports.asked('plain', 'work');
    expect(reports.isAsked('plain', 'work')).toBe(true);
    expect(reports.coordinatorsOf('plain')).toEqual(['work']);
    expect(reports.coordinatorsOf('plain')).toEqual([]);
    // Several subscribers each hear it; an archived one does not.
    reports.asked('plain', 'work');
    reports.asked('plain', 'orch');
    reports.asked('plain', 'gone');
    expect(reports.coordinatorsOf('plain')).toEqual(['work', 'orch']);
    reports.asked('plain', 'orch');
    expect(reports.coordinatorsOf('plain')).toEqual(['orch']);
    expect(reports.coordinatorsOf('plain')).toEqual([]);
    reports.asked('plain', 'orch');
    reports.unask('plain', 'orch');
    expect(reports.coordinatorsOf('plain')).toEqual([]);
    // Launched and messaged by the same Workspace Master: one report.
    reports.asked('launched', 'orch');
    expect(reports.coordinatorsOf('launched')).toEqual(['orch']);
  });

  it('sends the ended turn\'s last message, with what contributors add', async () => {
    vi.useFakeTimers();
    const { reports, items, sent } = setup();
    reports.addContributor(({ child, coordinator }) => ({ context: `for ${coordinator.id}`, extra: `EXTRA ${child.id}` }));
    items.set('launched', [
      { kind: 'user', id: 'u1', at: NOW, text: 'Do it', from: 'workspace-master' },
      { kind: 'assistant', id: 'a1', at: NOW, text: 'It is done.' },
    ]);
    reports.ended({ sessionId: 'launched', runId: 'first', reason: 'done' });
    // A queued message starts the next turn before the report is written: its text is not the result.
    items.get('launched')!.push({ kind: 'user', id: 'u2', at: NOW, text: 'next' }, { kind: 'assistant', id: 'a2', at: NOW, text: 'Other turn' });
    await vi.advanceTimersByTimeAsync(20);
    expect(sent).toEqual([{
      to: 'orch',
      text: 'howlness: The session "Title launched" (`launched`) for orch finished its turn.\n\nIts last message:\n> It is done.\n\nEXTRA launched',
      about: 'launched',
    }]);
    reports.ended({ sessionId: 'plain', runId: 'first', reason: 'done' });
    await vi.advanceTimersByTimeAsync(20);
    expect(sent).toHaveLength(1);
  });

  it('reports each real run once and leaves new subscriptions for the next real result', async () => {
    vi.useFakeTimers();
    const { reports, sent, items } = setup();
    items.set('launched', [{ kind: 'assistant', id: 'a1', at: NOW, text: 'Same result.' }]);
    const first = { sessionId: 'launched', runId: 'first', reason: 'done' } as const;
    reports.ended(first);
    await vi.advanceTimersByTimeAsync(20);

    reports.asked('launched', 'work');
    reports.ended({ ...first, runId: 'reminder', quiet: true });
    reports.ended(first);
    expect(reports.isAsked('launched', 'work')).toBe(true);
    await vi.advanceTimersByTimeAsync(20);
    expect(sent.map(({ to }) => to)).toEqual(['orch']);

    items.set('launched', [{ kind: 'assistant', id: 'a2', at: NOW, text: 'Same result.' }]);
    const second = { ...first, runId: 'second' };
    reports.ended(second);
    reports.ended(second);
    reports.ended(first);
    await vi.advanceTimersByTimeAsync(20);
    expect(sent.map(({ to }) => to)).toEqual(['orch', 'orch', 'work']);
    expect(sent[1]?.text).toBe(sent[0]?.text);
    expect(reports.isAsked('launched', 'work')).toBe(false);
  });
});

describe('inter-session helpers', () => {
  it('asks for a silent reply to a report, except for a handoff', () => {
    const report = childReport({ child: summary(), reason: 'done', last: 'All good.' });
    expect(isAppNotification(report)).toBe(true);
    expect(isAppNotification('Continue the work from the old session.')).toBe(false);
    expect(notificationRule('workspace-master')).toContain(`exactly ${QUIET_REPLY}`);
    expect(notificationRule('workspace-master')).toContain('short briefing');
    expect(notificationRule('workspace-master')).toContain('investigate');
    expect(notificationRule('workspace-master')).toContain('suggest_next_steps');
    expect(notificationRule('change master')).toContain('Workspace Master asked for this work');
    expect(notificationRule(null)).not.toContain('Workspace Master asked');
  });

  it('does not report a silent reply as a session\'s last message', () => {
    const items = [
      { kind: 'assistant', id: 'a', at: NOW, text: 'Real result' },
      { kind: 'assistant', id: 'b', at: NOW, text: QUIET_REPLY },
    ] as TimelineItem[];
    expect(lastAssistantText(items)).toBe('Real result');
  });
  it('takes a session id or the link the app copies', () => {
    expect(sessionIdOf('abc-123')).toBe('abc-123');
    expect(sessionIdOf(' howlness://session/abc-123 ')).toBe('abc-123');
    expect(sessionIdOf('howlness:session/abc-123')).toBe('abc-123');
    expect(sessionIdOf('<howlness://session/abc-123>')).toBe('abc-123');
    expect(sessionIdOf('howlness://file/x')).toBe('');
    expect(sessionIdOf('two words')).toBe('');
    expect(sessionIdOf(undefined)).toBe('');
  });

  it('refuses a wait that would close a cycle', () => {
    const waits = new WaitGraph();
    expect(waits.refusal('a', 'a')).toBe('that is this session');
    waits.add('b', 'a');
    expect(waits.refusal('a', 'b')).toMatch(/waiting \(directly or through others\) for this one/);
    waits.add('c', 'b');
    expect(waits.refusal('a', 'c')).toMatch(/waiting/);
    expect(waits.refusal('d', 'c')).toBeNull();
    waits.remove('b');
    expect(waits.refusal('a', 'c')).toBeNull();
    expect(waits.of('c')).toBe('b');
  });

  it('bounds waits and configures per turn, without touching the per-request cap', () => {
    const limits = new CoordinationLimits();
    limits.begin('s', true);
    for (let index = 0; index < MAX_TURN_WAITS; index += 1) expect(limits.claim('s', 'wait')).toBeNull();
    expect(limits.claim('s', 'wait')).toBe(TOO_MANY_WAITS);
    limits.release('s', 'wait');
    expect(limits.claim('s', 'wait')).toBeNull();
    for (let index = 0; index < MAX_TURN_CONFIGURES; index += 1) expect(limits.claim('s', 'configure')).toBeNull();
    expect(limits.claim('s', 'configure')).toBe(TOO_MANY_CONFIGURES);
    // Neither counts as starting or messaging a session.
    expect(limits.claim('s', 'message')).toBeNull();
  });

  it('lets anyone change another session but not an archived one', () => {
    expect(configureRefusal({ id: 'o' }, target({ scopeId: 'elsewhere' }))).toBeNull();
    expect(configureRefusal({ id: 'o' }, target({ archivedAt: NOW }))).toBe('that session is archived');
    expect(configureRefusal({ id: 'o' }, null)).toBe('there is no session with this id');
  });

  it('writes a numbered transcript that names who wrote each message and pages back', () => {
    const items: TimelineItem[] = [
      { kind: 'user', id: 'u1', at: NOW, text: 'Fix it' },
      { kind: 'thinking', id: 't1', at: NOW, text: 'hmm' },
      { kind: 'tool', id: 'x1', at: NOW, callId: 'c', name: 'bash', title: 'npm test', resultText: 'ok', ok: true },
      { kind: 'assistant', id: 'a1', at: NOW, text: 'Fixed.' },
      { kind: 'user', id: 'u2', at: NOW, text: 'Also this', from: 'session', sender: { sessionId: 's9', title: 'Planner' } },
      { kind: 'user', id: 'u3', at: NOW, text: 'howlness: …', from: 'app', sender: { sessionId: 's8', title: 'Child' } },
    ];
    const all = transcriptText(items, { limit: 30 });
    expect(all).toBe([
      'Items 0–5 of 6.',
      '[0] user: Fix it',
      '[2] tool bash (npm test): ok → ok',
      '[3] assistant: Fixed.',
      '[4] session "Planner" (s9): Also this',
      '[5] howlness, about session "Child" (s8): howlness: …',
    ].join('\n'));
    expect(transcriptText(items, { limit: 2 })).toBe('Items 4–5 of 6; pass before=4 for earlier ones.\n[4] session "Planner" (s9): Also this\n[5] howlness, about session "Child" (s8): howlness: …');
    expect(transcriptText(items, { limit: 2, before: 4 })).toMatch(/^Items 2–3 of 6; pass before=2/);
    expect(transcriptText([], { limit: 5 })).toBe('The transcript is empty.');
    const long = Array.from({ length: 40 }, (_, index): TimelineItem => ({ kind: 'assistant', id: `a${index}`, at: NOW, text: 'x'.repeat(2000) }));
    const cut = transcriptText(long, { limit: 40 });
    expect(cut.length).toBeLessThanOrEqual(READ_TOTAL_MAX + 200);
    expect(cut).toMatch(/^Items \d+–39 of 40; pass before=/);
  });

  it('tells the model who wrote a message', () => {
    expect(senderNote({ sessionId: 's9', title: 'Planner' })).toMatch(/^<session_sender>\nhowlness: this message comes from the session "Planner" \(`s9`\), not from the user\./);
  });
});

describe('read_session diagnostics', () => {
  const T0 = Date.parse('2026-12-13T10:00:00.000Z');
  const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();

  it('says the transcript is empty rather than reporting nothing', () => {
    expect(diagnosticsText([], { file: 'x.jsonl' })).toBe('The transcript is empty. File: x.jsonl');
  });

  it('reports failures with their cause, the slowest calls, the quiet gaps and the changed settings', () => {
    const items: TimelineItem[] = [
      { kind: 'user', id: 'u1', at: at(0), text: 'Fix it' },
      { kind: 'tool', id: 't1', at: at(1), callId: 'c1', name: 'bash', title: 'npm test', resultText: '\nError: 3 tests failed\n  at x', ok: false, durationMs: 42_000 },
      { kind: 'tool', id: 't2', at: at(50), callId: 'c2', name: 'read', title: 'a.ts', resultText: 'ok', ok: true, durationMs: 12 },
      { kind: 'config', id: 'cf1', at: at(51), changes: [{ field: 'effort', from: 'high', to: 'low', applied: true }] },
      { kind: 'tool', id: 't3', at: at(400), callId: 'c3', name: 'bash', title: 'sleep' },
      { kind: 'error', id: 'e1', at: at(401), text: 'Provider returned 529' },
    ];
    const text = diagnosticsText(items, { file: 'C:/data/s.timeline.jsonl', state: 'idle' });
    expect(text).toContain('Transcript: 6 items, 1 prompt, 3 tool calls, 6m 41s from the first item');
    expect(text).toContain('File (one JSON item per line, grep it for anything below): C:/data/s.timeline.jsonl');
    expect(text).toContain('Failed tool calls: 1 · still running or never finished: 1 · errors shown to the user: 1');
    expect(text).toContain('- [1] bash (npm test) at 2026-12-13T10:00:01.000Z: Error: 3 tests failed');
    expect(text).toContain('- [5] 2026-12-13T10:06:41.000Z: Provider returned 529');
    expect(text).toContain('- [1] bash (npm test): 42s (failed)');
    expect(text).toContain('5m 49s between [3] config and [4] tool');
    expect(text).toContain('settings changed: effort high → low');
  });

  it('warns about a session that says it is running but has written nothing for a while', () => {
    const items: TimelineItem[] = [{ kind: 'user', id: 'u1', at: at(0), text: 'Go' }];
    expect(diagnosticsText(items, { state: 'running', now: T0 + 5 * 60_000 })).toContain('running but nothing has been written for 5m 00s');
    expect(diagnosticsText(items, { state: 'idle', now: T0 + 5 * 60_000 })).not.toContain('nothing has been written');
  });
});

describe('what a blocking wait costs the turn', () => {
  it('writes the time it held in minutes and seconds', () => {
    expect([0, 5, 59, 60, 227, 1862].map(heldFor)).toEqual(['0s', '5s', '59s', '1m00s', '3m47s', '31m02s']);
  });

  it('says what the wait bought, and points at the path that costs nothing', () => {
    expect(waitCost(227)).toBe('Blocked 3m47s of this turn; nothing else could run meanwhile.');
    expect(waitCost(0.4)).toBe('It returned at once, so this turn was not held.');
    expect(waitCost(300, 'timeout')).toContain('The wait ended after 5m00s without an answer, so it bought nothing');
    expect(waitCost(300, 'timeout')).toContain('its last message arrives as your next message');
    expect(waitCost(12, 'stopped')).toContain('The wait was stopped after 12s, so it bought nothing');
  });

  it('reports the session, its state, the cost and its last message', () => {
    const text = waitReport({
      title: 'Slow worker', id: 's1', outcome: 'is idle', state: 'idle', last: 'Done.\nAll tests pass.', seconds: 227,
    });
    expect(text.split('\n')[0]).toBe('Session "Slow worker" (s1) is idle. State: idle.');
    expect(text).toContain('Blocked 3m47s of this turn; nothing else could run meanwhile.');
    expect(text).toContain('Its last message:\n> Done.\n> All tests pass.');
  });
});
