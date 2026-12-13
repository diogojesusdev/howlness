import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary, TimelineItem } from '@howlness/protocol';
import {
  archiveRefusal,
  childReport,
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
  steerRefusal,
  stopRefusal,
  DEFAULT_MAX_PARALLEL_SESSIONS,
  MAX_COORDINATED_SESSIONS,
  MAX_PARALLEL_SESSIONS,
  parallelRefusal,
  parallelSessionCap,
  renameRefusal,
  SECOND_START,
  workingSessions,
  type CapSession,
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

/**
 * The parallel cap: a scope may only have so many sessions another session
 * started working at once. It is the failure the user reported: an orchestrator
 * answered every request with a new session and twelve ended up working.
 */
describe('the parallel cap', () => {
  const capped = (over: Partial<CapSession> = {}): CapSession => ({
    id: 'c1', title: 'Child', scopeId: 'scope', archivedAt: null, launchedBy: 'o', running: false, waitingOn: null, ...over,
  });

  it('defaults to 4 and clamps what settings says into 1-16', () => {
    expect(DEFAULT_MAX_PARALLEL_SESSIONS).toBe(4);
    expect(parallelSessionCap(undefined)).toBe(4);
    expect(parallelSessionCap(null)).toBe(4);
    expect(parallelSessionCap(6)).toBe(6);
    expect(parallelSessionCap(99)).toBe(MAX_PARALLEL_SESSIONS);
    expect(parallelSessionCap(0)).toBe(1);
    expect(parallelSessionCap(-3)).toBe(1);
    expect(parallelSessionCap(Number.NaN)).toBe(4);
    expect(parallelSessionCap('4' as unknown as number)).toBe(4);
  });

  it('counts the sessions another session started with a turn open, in this scope only', () => {
    const sessions = [
      capped({ id: 'running', running: true }),
      capped({ id: 'asked', waitingOn: 'Which branch?' }),
      capped({ id: 'idle' }),
      capped({ id: 'archived', running: true, archivedAt: NOW }),
      capped({ id: 'mine', running: true, launchedBy: null }),
      capped({ id: 'elsewhere', running: true, scopeId: 'other' }),
    ];
    expect(workingSessions('scope', sessions).map((session) => session.id)).toEqual(['running', 'asked']);
  });

  it('lets a start through below the cap and names the working sessions at it', () => {
    const working = [
      { id: 'a1', title: 'Apply: fix review findings' },
      { id: 'a2', title: 'Port the pickers' },
      { id: 'a3', title: 'Explore the landing script' },
      { id: 'a4', title: 'Check the docs' },
    ];
    expect(parallelRefusal(working.slice(0, 3), 4)).toBeNull();
    const refused = parallelRefusal(working, 4)!;
    expect(refused).toContain('The parallel limit of 4 working sessions was reached');
    expect(refused).toContain('is not queued');
    for (const session of working) expect(refused).toContain(`${session.title} (${session.id})`);
    expect(refused).toContain('message_session');
    expect(refused).toContain('wait_for_session');
  });

  it('says one session in the singular, and refuses even the first when the cap is 1', () => {
    expect(parallelRefusal([{ id: 'a1', title: 'One' }], 1)).toContain('The parallel limit of 1 working session was reached');
  });

  it('keeps the per-message limit of 3 its own rule', () => {
    // Raising or lowering the parallel cap must not touch what a user message may set off.
    expect(MAX_COORDINATED_SESSIONS).toBe(3);
    expect(parallelSessionCap(16)).toBe(16);
    const limits = new CoordinationLimits();
    limits.begin('o', true);
    expect(limits.claim('o', 'start', { oneStartPerTurn: true })).toBeNull();
    limits.begin('o', false);
    expect(limits.claim('o', 'start', { oneStartPerTurn: true })).toBeNull();
    limits.begin('o', false);
    expect(limits.claim('o', 'start', { oneStartPerTurn: true })).toBeNull();
    limits.begin('o', false);
    expect(limits.claim('o', 'start', { oneStartPerTurn: true })).toBe(COORDINATION_LIMIT);
  });
});

describe('who may be messaged, renamed or archived', () => {
  const me = { id: 'o', scopeId: 'scope' };

  it('never messages a session that waits for the user or works; any scope is fine', () => {
    expect(messageRefusal(me, target())).toBeNull();
    expect(messageRefusal(me, target({ waitingOn: 'Which approach?' })))
      .toBe('that session waits for the user\'s answer to "Which approach?". Only the user answers it: tell them to answer it in that session');
    expect(messageRefusal(me, target({ running: true }))).toMatch(/^that session is working right now\. Wait for its result/);
    expect(messageRefusal(me, target({ scopeId: 'other' }))).toBeNull();
    expect(messageRefusal(me, null)).toBe('there is no session with this id');
    expect(messageRefusal(me, target({ id: 'o' }))).toBe('that is this session; just answer here');
    expect(messageRefusal(me, target({ archivedAt: NOW }))).toMatch(/archived/);
  });

  it('steers only a session that is working, and never one that waits for an answer', () => {
    expect(steerRefusal(me, target({ running: true }))).toBeNull();
    expect(steerRefusal(me, target())).toBeNull();
    expect(steerRefusal(me, target({ waitingOn: 'Which approach?' })))
      .toBe('that session waits for the user\'s answer to "Which approach?". Only the user answers it: tell them to answer it in that session');
    expect(steerRefusal(me, target({ id: 'o' }))).toBe('that is this session; just answer here');
    expect(steerRefusal(me, target({ archivedAt: NOW }))).toMatch(/archived/);
    expect(steerRefusal(me, null)).toBe('there is no session with this id');
  });

  it('stops a working session of its own scope, and refuses itself, idle, temporary and foreign ones', () => {
    expect(stopRefusal(me, target({ running: true }))).toBeNull();
    // A session waiting for an answer is still running a turn: stopping it settles the question.
    expect(stopRefusal(me, target({ running: true, waitingOn: 'q' }))).toBeNull();
    expect(stopRefusal(me, target({ id: 'o', running: true }))).toBe('that is this session; you cannot stop your own turn');
    expect(stopRefusal(me, target())).toBe('it is not running a turn right now, so there is nothing to stop');
    expect(stopRefusal(me, target({ running: true, temporary: true }))).toMatch(/^it is a temporary session/);
    expect(stopRefusal(me, target({ running: true, archivedAt: NOW }))).toMatch(/archived/);
    expect(stopRefusal(me, target({ running: true, scopeId: 'other' }))).toBe('no session with this id belongs to this repo or folder');
    expect(stopRefusal(me, null)).toBe('no session with this id belongs to this repo or folder');
  });

  it('never archives a running or waiting session or itself; renames any of its scope itself included', () => {
    expect(archiveRefusal(me, target())).toBeNull();
    expect(archiveRefusal(me, target({ running: true }))).toBe('it is working right now');
    expect(archiveRefusal(me, target({ waitingOn: 'q' }))).toBe('it waits for the user\'s answer');
    expect(archiveRefusal(me, target({ waitingOn: 'q', waitingOnSession: { id: 'p1', title: 'Launcher' } }))).toBe('it waits for another session\'s answer');
    expect(archiveRefusal(me, target({ id: 'o' }))).toBe('that is this session');
    expect(archiveRefusal(me, target({ kind: 'orchestrator' }))).toBe('it is the orchestrator or a change master, which are always kept');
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

describe('the leads: one orchestrator per workspace, one change master per change', () => {
  it('tells them apart by the OpenSpec tag', () => {
    expect(leadRole({ kind: 'orchestrator' })).toBe('orchestrator');
    expect(leadRole({ kind: 'orchestrator', openspec: null })).toBe('orchestrator');
    expect(leadRole({ kind: 'orchestrator', openspec: { change: 'c', stage: null } })).toBe('change master');
    expect(leadRole({ kind: 'orchestrator', openspec: { change: 'c', stage: 'Apply' } })).toBeNull();
    expect(leadRole({ kind: 'work', openspec: { change: 'c', stage: null } })).toBeNull();
  });

  it('shares one creation between callers that ask at the same time, and reuses what exists', async () => {
    const locks = new LeadLocks();
    const found: SessionSummary[] = [];
    let made = 0;
    const make = async () => {
      made += 1;
      await Promise.resolve();
      const created = summary({ id: `lead${made}`, kind: 'orchestrator' });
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
      ['orch', { id: 'orch', scopeId: 'scope', kind: 'orchestrator' }],
      ['work', { id: 'work', scopeId: 'scope', kind: 'work' }],
      ['gone', { id: 'gone', scopeId: 'scope', kind: 'orchestrator', archivedAt: NOW }],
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

  it('reports to the orchestrator that launched the session, every turn, and to any session that subscribed, once', () => {
    const { reports } = setup();
    expect(reports.coordinatorsOf('launched')).toEqual(['orch']);
    expect(reports.coordinatorsOf('launched')).toEqual(['orch']);
    // Launching alone tells only an orchestrator, and never an archived one.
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
      about: 'launched',
    }]);
    reports.ended('plain', 'done', null);
    await vi.advanceTimersByTimeAsync(20);
    expect(sent).toHaveLength(1);
  });
});

describe('inter-session helpers', () => {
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
