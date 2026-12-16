import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { awaitsApproval, findChangeMaster, findOrchestrator, isOrchestrator, leadIsEmpty, launchedLine, launchedSessions, launchedState, leadBlockRows, leadBlockWorkerIds, leadRole, leadWorkerIds, contactTitle, recoveryLabel, nestLaunched, parentOf, stateMark, subagentsOf, waitingFor, waitingText, inStageOrder } from './orchestration';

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

  it('keeps a stopped session in the block, and again once it is resumed', () => {
    // Stop leaves the session `interrupted` with the lead that launched it; resuming runs it again. Neither detaches it.
    const stopped = session('stopped', { launchedBy: 'orch', createdAt: at(31), state: 'interrupted', lastTurnEndedAt: at(33) });
    expect(launchedSessions(orchestrator, [orchestrator, stopped]).map((item) => item.id)).toEqual(['stopped']);
    expect(launchedSessions(orchestrator, [orchestrator, stopped], { sinceRequest: true }).map((item) => item.id)).toEqual(['stopped']);
    expect(launchedLine(stopped).text).toBe('Stopped');
    const resumed = { ...stopped, state: 'running' as const };
    expect(launchedSessions(orchestrator, [orchestrator, resumed]).map((item) => item.id)).toEqual(['stopped']);
    expect(waitingFor(orchestrator, [orchestrator, resumed]).map((item) => item.id)).toEqual(['stopped']);
  });

  it('keeps a change master out of the orchestrator\'s block, but still waits for it', () => {
    const master = session('master', { messagedBy: 'orch', messagedAt: at(35), state: 'running', kind: 'orchestrator', openspec: { change: 'desk-201', stage: null } });
    expect(launchedSessions(orchestrator, [orchestrator, master]).map((item) => item.id)).toEqual([]);
    expect(launchedSessions(orchestrator, [orchestrator, master], { leads: true }).map((item) => item.id)).toEqual(['master']);
    expect(waitingFor(orchestrator, [orchestrator, master]).map((item) => item.id)).toEqual(['master']);
  });

  it('lists every session it started or messaged, needs-you first then running, failed and idle', () => {
    expect(launchedSessions(orchestrator, list).map((item) => item.id)).toEqual(['asks', 'busy', 'failed', 'fresh', 'old']);
    // The OpenSpec panel's narrower view: what still runs or waits, plus what it launched for the last request.
    expect(launchedSessions(orchestrator, list, { sinceRequest: true }).map((item) => item.id)).toEqual(['asks', 'busy', 'failed', 'fresh']);
    expect(waitingFor(orchestrator, list).map((item) => item.id)).toEqual(['asks', 'busy']);
  });

  it('keeps a finished session after the lead gets a new request, or messages it again', () => {
    const finished = session('finished', { launchedBy: 'orch', createdAt: at(5), messagedBy: 'orch', messagedAt: at(6), lastTurnEndedAt: at(7), updatedAt: at(7), lastResult: 'Done.' });
    const afterRequest = session('orch', { kind: 'orchestrator', requestAt: at(50) });
    expect(launchedSessions(afterRequest, [afterRequest, finished]).map((item) => item.id)).toEqual([finished.id]);
    const messagedAgain = session('orch', { kind: 'orchestrator', requestAt: at(50) });
    expect(launchedSessions(messagedAgain, [messagedAgain, finished]).map((item) => item.id)).toEqual([finished.id]);
    // It is only the last-request view that puts it away.
    expect(launchedSessions(afterRequest, [afterRequest, finished], { sinceRequest: true })).toEqual([]);
  });

  it('leaves out archived, temporary and sub-agent sessions, and the ones it did not drive', () => {
    const other = [
      orchestrator,
      session('kept', { launchedBy: 'orch' }),
      session('archived', { launchedBy: 'orch', archivedAt: at(36) }),
      session('temp', { messagedBy: 'orch', kind: 'temporary' }),
      session('sub', { launchedBy: 'orch', parentId: 'kept' }),
      session('stranger', { launchedBy: 'someone' }),
    ];
    expect(launchedSessions(orchestrator, other).map((item) => item.id)).toEqual(['kept']);
    expect(waitingFor(orchestrator, [...other, session('busy', { messagedBy: 'orch', state: 'running' })]).map((item) => item.id)).toEqual(['busy']);
  });

  it('says how each one stands, with the last result once finished', () => {
    expect(launchedState(list[4]!)).toBe('needs');
    expect(launchedLine(list[4]!)).toEqual({ text: 'Waiting for your answer', tone: 'amber' });
    expect(launchedLine(list[3]!)).toEqual({ text: 'Working…', tone: 'green' });
    expect(launchedLine(list[5]!).tone).toBe('red');
    expect(launchedLine(list[2]!)).toEqual({ text: 'Finished · “All tests pass.”', tone: '' });
    expect(launchedLine(session('x')).text).toBe('Idle');
  });

  it('marks a session that waits on a question with needs, even though its turn still runs', () => {
    expect(stateMark(session('asks', { state: 'running', hasQuestions: true }))).toBe('needs');
    expect(stateMark(session('asks', { state: 'needs' }))).toBe('needs');
    expect(stateMark(session('busy', { state: 'running' }))).toBe('running');
    expect(stateMark(session('failed', { state: 'error' }))).toBe('failed');
    expect(stateMark(session('stopped', { state: 'interrupted' }))).toBe('failed');
  });

  it('tells what a waiting session waits for apart: a question or a tool approval', () => {
    const question = session('asks', { state: 'needs', hasQuestions: true });
    const permission = session('asks', { state: 'needs', hasQuestions: true, awaitsApproval: true });
    expect(stateMark(question)).toBe('needs');
    expect(stateMark(permission)).toBe('needs');
    expect(awaitsApproval(question)).toBe(false);
    expect(awaitsApproval(permission)).toBe(true);
    expect(waitingText(question)).toBe('Waiting for your answer');
    expect(launchedLine(question)).toEqual({ text: 'Waiting for your answer', tone: 'amber' });
    // The mark is still `needs`; the rail draws the shield from this, not the question mark.
    expect(waitingText(permission)).toBe('Waiting for you to allow a tool');
    expect(launchedLine(permission)).toEqual({ text: 'Waiting for you to allow a tool', tone: 'amber' });
  });

  it('gives a finished turn its own check, and a session that never ran nothing', () => {
    expect(stateMark(session('done', { lastTurnEndedAt: at(6) }))).toBe('done');
    expect(stateMark(session('idle'))).toBe('');
    expect(stateMark(session('finished-but-asked', { state: 'needs', lastTurnEndedAt: at(6) }))).toBe('needs');
  });

  it('nests the sessions a session started under it in the rail', () => {
    const rail = [orchestrator, session('a'), session('child', { launchedBy: 'orch' }), session('b', { messagedBy: 'orch' }), session('byWork', { launchedBy: 'a' })];
    expect(nestLaunched(rail).map(({ session: item, nested }) => `${item.id}${nested ? '>' : ''}`)).toEqual(['orch', 'child>', 'a', 'byWork>', 'b']);
    // A launcher that is not in the list leaves its sessions where they are.
    expect(nestLaunched(rail.slice(1)).filter((row) => row.nested).map((row) => row.session.id)).toEqual(['byWork']);
  });
});

describe('isOrchestrator', () => {
  it('is true for the orchestrator kind and for the Orchestrator preset', () => {
    expect(isOrchestrator(orchestrator)).toBe(true);
    expect(isOrchestrator(session('p', { presetId: 'orchestrator' }))).toBe(true);
    expect(isOrchestrator(session('w', { presetId: 'default' }))).toBe(false);
  });
});

describe('leads: the workspace orchestrator and a change\'s change master', () => {
  const master = session('master', { kind: 'orchestrator', openspec: { change: 'c1', stage: null } });
  const other = session('master2', { kind: 'orchestrator', openspec: { change: 'c2', stage: null } });

  it('tells the two roles apart by the change tag', () => {
    expect(leadRole(orchestrator)).toBe('orchestrator');
    expect(leadRole(master)).toBe('change master');
    expect(leadRole(session('stage', { openspec: { change: 'c1', stage: 'Apply' } }))).toBeNull();
    expect(leadRole(session('tagged', { kind: 'orchestrator', openspec: { change: 'c1', stage: 'Apply' } }))).toBeNull();
    expect(leadRole(session('plain'))).toBeNull();
  });

  it('finds the orchestrator of a workspace and the change master of a change, never an archived or another workspace\'s', () => {
    const list = [
      session('gone', { kind: 'orchestrator', archivedAt: at(5) }),
      session('elsewhere', { kind: 'orchestrator', scopeId: 'other' }),
      master, other, orchestrator,
    ];
    expect(findOrchestrator(list, 'scope')?.id).toBe('orch');
    expect(findOrchestrator([list[0]!, list[1]!], 'scope')).toBeNull();
    expect(findChangeMaster(list, 'scope', 'c1')?.id).toBe('master');
    expect(findChangeMaster(list, 'scope', 'c2')?.id).toBe('master2');
    expect(findChangeMaster(list, 'scope', 'c3')).toBeNull();
  });

  it('calls a lead empty until the user wrote to it, and again once the view was cleared past that prompt', () => {
    expect(leadIsEmpty(null)).toBe(true);
    expect(leadIsEmpty(session('fresh', { kind: 'orchestrator' }))).toBe(true);
    const asked = session('asked', { kind: 'orchestrator', requestAt: at(30) });
    expect(leadIsEmpty(asked)).toBe(false);
    expect(leadIsEmpty(asked, null)).toBe(false);
    expect(leadIsEmpty(asked, at(40))).toBe(true);
    expect(leadIsEmpty(asked, at(20))).toBe(false);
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

  it('does not give the workspace orchestrator a Back link when a worker messages it', () => {
    const worker = session('worker', { launchedBy: 'orch' });
    expect(parentOf({ ...orchestrator, messagedBy: worker.id }, [...all, worker])).toBeNull();
  });

  it('still links a change master back to the workspace orchestrator that messaged it', () => {
    const master = session('master', { kind: 'orchestrator', openspec: { change: 'c1', stage: null }, messagedBy: 'orch' });
    expect(parentOf(master, all)?.session).toBe(orchestrator);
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

describe('nestLaunched: sub-agents (workers)', () => {
  const shape = (rows: Array<{ session: SessionSummary; nested: boolean; worker: boolean }>) =>
    rows.map((row) => `${row.session.id}${row.nested ? '>' : ''}${row.worker ? 'w' : ''}`);

  it('nests a session\'s sub-agents under it, after what it started, in creation order', () => {
    const parent = session('parent', { createdAt: at(1) });
    const started = session('started', { launchedBy: 'parent', createdAt: at(3) });
    const rows = nestLaunched([
      session('worker-b', { parentId: 'parent', createdAt: at(9) }),
      started,
      parent,
      session('worker-a', { parentId: 'parent', createdAt: at(6) }),
      session('other'),
    ]);
    expect(shape(rows)).toEqual(['parent', 'started>', 'worker-a>w', 'worker-b>w', 'other']);
  });

  it('keeps a worker whose spawner is gone, at the end and still marked', () => {
    expect(shape(nestLaunched([session('orphan', { parentId: 'gone' }), session('real')]))).toEqual(['real', 'orphanw']);
    expect(shape(nestLaunched([session('orphan', { parentId: 'gone' }), session('real')]))).not.toContain('orphan>w');
  });

  it('nests the workers of a worker under it', () => {
    expect(shape(nestLaunched([session('p'), session('c', { parentId: 'p' }), session('g', { parentId: 'c' })])))
      .toEqual(['p', 'c>w', 'g>w']);
  });
});

describe('subagentsOf (the header\'s sub-agents group)', () => {
  it('lists the sessions it spawned, in creation order, and nothing else', () => {
    const list = [
      session('late', { parentId: 'parent', createdAt: at(9) }),
      session('parent'),
      session('early', { parentId: 'parent', createdAt: at(3) }),
      session('launched', { launchedBy: 'parent', createdAt: at(2) }),
      session('other', { parentId: 'elsewhere' }),
    ];
    expect(subagentsOf('parent', list).map((item) => item.id)).toEqual(['early', 'late']);
  });

  it('leaves out an archived sub-agent, and never lists the session as its own child', () => {
    const list = [
      session('gone', { parentId: 'parent', archivedAt: at(20) }),
      session('here', { parentId: 'parent' }),
      session('parent', { parentId: 'parent' }),
    ];
    expect(subagentsOf('parent', list).map((item) => item.id)).toEqual(['here']);
  });

  it('has nothing for a session that spawned none', () => {
    expect(subagentsOf('parent', [session('parent'), session('a')])).toEqual([]);
  });
});

describe('leadBlockRows (the block under a lead\'s card)', () => {
  it('indents follow-up stages under the stage they follow, only when that stage has a session', () => {
    const master = session('m', { kind: 'orchestrator', openspec: { change: 'c', stage: null } });
    const tagged = (id: string, stage: string, minute: number) => session(id, { launchedBy: 'm', createdAt: at(minute), openspec: { change: 'c', stage } });
    const depths = (items: SessionSummary[]) => leadBlockRows(master, [master, ...items]).map((row) => `${row.session.id}:${row.depth}`);
    expect(depths([tagged('cr', 'Code review', 3), tagged('apply', 'Apply', 1), tagged('rev', 'Review', 2)])).toEqual(['rev:0', 'apply:0', 'cr:1']);
    expect(depths([tagged('prop', 'Propose', 1), tagged('rev', 'Review', 2)])).toEqual(['prop:0', 'rev:1']);
  });

  it('draws the sub-agents of an archived stage of the change in the change master\'s block', () => {
    const master = session('m', { kind: 'orchestrator', openspec: { change: 'c', stage: null } });
    const apply = session('apply', { archivedAt: at(20), openspec: { change: 'c', stage: 'Apply' } });
    const worker = (id: string, minute: number) => session(id, { parentId: 'apply', createdAt: at(minute) });
    const other = session('o-apply', { archivedAt: at(20), openspec: { change: 'other', stage: 'Apply' } });
    const rows = leadBlockRows(master, [master, apply, other, worker('w2', 2), worker('w1', 1), session('o-w', { parentId: 'o-apply' })]);
    expect(rows.map((row) => `${row.session.id}:${row.depth}:${row.worker}`)).toEqual(['w1:0:true', 'w2:0:true']);
    expect(leadWorkerIds([master, apply, worker('w1', 1)], master.scopeId)).toEqual(['w1']);
  });

  const lead = session('orch', { kind: 'orchestrator', requestAt: at(30) });
  const stage = session('stage', { launchedBy: 'orch', createdAt: at(10) });
  const ownWorker = session('own', { parentId: 'orch', createdAt: at(12) });
  const stageWorker = session('stage-worker', { parentId: 'stage', createdAt: at(13) });
  const rows = leadBlockRows(lead, [lead, stage, ownWorker, stageWorker, session('mine')]);

  it('puts the orchestrator\'s own sub-agents first, above what it launched', () => {
    expect(rows.map((row) => row.session.id)).toEqual(['own', 'stage', 'stage-worker']);
    expect(rows[0]).toEqual({ session: ownWorker, depth: 0, worker: true });
  });

  it('puts a launched session\'s sub-agent under it, one indent deeper, as a worker', () => {
    expect(rows[1]).toEqual({ session: stage, depth: 0, worker: false });
    expect(rows[2]).toEqual({ session: stageWorker, depth: 1, worker: true });
  });

  it('keeps sub-agents out of the launched count, and names the ones the rail must leave out', () => {
    expect(launchedSessions(lead, [lead, stage, ownWorker, stageWorker]).map((item) => item.id)).toEqual(['stage']);
    expect(leadBlockWorkerIds(lead, [lead, stage, ownWorker, stageWorker])).toEqual(['own', 'stage-worker']);
  });

  it('leaves an orphan worker to the list, and an archived one out of the block', () => {
    expect(leadBlockWorkerIds(lead, [lead, session('orphan', { parentId: 'gone' })])).toEqual([]);
    expect(leadBlockWorkerIds(lead, [lead, session('gone-worker', { parentId: 'orch', archivedAt: at(20) })])).toEqual([]);
  });
});

describe('leadWorkerIds (the workers every lead draws, in any list)', () => {
  const orch = session('orch', { kind: 'orchestrator' });
  const master = session('master', { kind: 'orchestrator', openspec: { change: 'demo', stage: null } });
  it('collects the workers of the orchestrator and of a change master alike', () => {
    const list = [orch, master, session('w-orch', { parentId: 'orch' }), session('w-master', { parentId: 'master' }), session('mine')];
    expect(leadWorkerIds(list, 'scope').sort()).toEqual(['w-master', 'w-orch']);
  });
  it('leaves an ordinary session\'s worker, a stage session\'s worker and another scope\'s lead out', () => {
    const stage = session('stage', { openspec: { change: 'demo', stage: 'apply' } });
    const otherLead = session('other-orch', { kind: 'orchestrator', scopeId: 'other' });
    const list = [master, stage, otherLead, session('plain'), session('w-plain', { parentId: 'plain' }), session('w-stage', { parentId: 'stage' }), session('w-other', { parentId: 'other-orch', scopeId: 'other' })];
    expect(leadWorkerIds(list, 'scope')).toEqual([]);
  });
});

describe('contactTitle (in contact with the lead)', () => {
  it('is empty without engine contact and names the lead role when there is', () => {
    const lead = session('o1', { kind: 'orchestrator', title: 'Orchestrator' });
    expect(contactTitle(session('a', { launchedBy: 'o1' }), [lead])).toBe('');
    expect(contactTitle(session('a', { launchedBy: 'o1', contact: { with: 'o1', reason: 'waiting' } }), [lead])).toMatch(/orchestrator: it is waiting/);
    const master = session('m1', { kind: 'orchestrator', openspec: { change: 'c', stage: null } as never });
    expect(contactTitle(session('b', { launchedBy: 'm1', contact: { with: 'm1', reason: 'question' } }), [master])).toMatch(/change master: a question/);
    expect(contactTitle(session('c', { contact: { with: 'gone', reason: 'unread' } }), [])).toMatch(/its orchestrator: a message/);
  });
});

describe('failure visibility', () => {
  it('names the lead that was told, and the engine retry', () => {
    const master = session('m1', { kind: 'orchestrator', openspec: { change: 'c', stage: null } });
    expect(contactTitle(session('a', { contact: { with: 'm1', reason: 'failed' } }), [master])).toMatch(/failed and the change master was told/);
    expect(contactTitle(session('a', { contact: { with: 'm1', reason: 'retrying' } }), [master])).toMatch(/change master is retrying/);
    expect(recoveryLabel(session('a'), [])).toBeNull();
    expect(recoveryLabel(session('a', { recovery: { phase: 'retrying', attempt: 2, max: 3 } }), [])?.label).toBe('retrying 2/3');
    const told = recoveryLabel(session('a', { state: 'error', recovery: { phase: 'notified', lead: 'm1', recoveries: 1, cap: 3 } }), [master]);
    expect(told?.label).toBe('change master told');
    expect(told?.title).toMatch(/1 of 3 recoveries used/);
  });
});

describe('inStageOrder', () => {
  it('lists a change master\'s sessions in OpenSpec order, the newest run of a stage first', () => {
    const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, '0')}:00Z`;
    const make = (id: string, stage: string | null, minute: number) => ({ id, createdAt: at(minute), openspec: stage ? { change: 'c', stage } : null }) as unknown as SessionSummary;
    const order = inStageOrder([make('apply', 'Apply', 1), make('none', null, 0), make('review', 'Review', 2), make('propose', 'Propose', 3), make('custom', 'Lint', 0)]);
    expect(order.map((session) => session.id)).toEqual(['propose', 'review', 'apply', 'custom', 'none']);
  });

  it('puts the newest run first inside a stage, and keeps each custom stage together', () => {
    const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, '0')}:00Z`;
    const make = (id: string, stage: string | null, minute: number) => ({ id, createdAt: at(minute), openspec: stage ? { change: 'c', stage } : null }) as unknown as SessionSummary;
    const order = inStageOrder([
      make('review-old', 'Code review', 1), make('quality', 'Code quality', 2), make('review-new', 'Code review', 5),
      make('sonar-1', 'SonarQube', 3), make('lint', 'Lint', 4), make('sonar-2', 'SonarQube', 6),
    ]);
    expect(order.map((session) => session.id)).toEqual(['review-new', 'review-old', 'quality', 'lint', 'sonar-2', 'sonar-1']);
  });
});
