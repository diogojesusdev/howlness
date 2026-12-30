import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { awaitsApproval, blockingWaitText, findChangeMaster, findWorkspaceMaster, inLeadWorkspace, isWorkspaceMaster, leadBackOf, leadClearNote, leadIsEmpty, launchedLine, launchedSessions, launchedState, leadBlockRows, leadRole, contactTitle, recoveryLabel, nestLaunched, parentOf, stateMark, subagentActivityBySpawner, subagentsOf, waitingFor, waitingText, inStageOrder, workingCount } from './orchestration';

const at = (minute: number) => `2026-12-09T10:${String(minute).padStart(2, '0')}:00.000Z`;

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: at(0), updatedAt: at(0), cwd: '/x', costUsd: 0, tokens: 0, ...over,
});

const workspaceMaster = session('orch', { kind: 'workspace-master', requestAt: at(30) });

describe('workingCount (selecting sessions to remove)', () => {
  it('counts running and waiting sessions, not idle, failed or finished ones', () => {
    const list = [
      session('run', { state: 'running' }), session('ask', { state: 'needs' }), session('idle'),
      session('fail', { state: 'error' }), session('done', { lastTurnEndedAt: at(5) }),
    ];
    expect(workingCount(list)).toBe(2);
    expect(workingCount([])).toBe(0);
  });
});

describe('the rail in select mode', () => {
  it('draws the row marks, the state included, in select mode too, from the same snippet as outside it', () => {
    const rail = readFileSync(new URL('./components/ScopeRail.svelte', import.meta.url), 'utf8');
    const rows = rail.match(/\{#snippet sessionRow\([\s\S]*?\n\{\/snippet\}/)?.[0] ?? '';
    const selectBranch = rows.slice(rows.indexOf('{#if selecting}'), rows.indexOf('{:else if renamingSession'));
    expect(selectBranch).toContain('{@render rowTrail(');
    expect(rows.match(/\{@render rowTrail\(/g)?.length).toBe(2);
  });
});

describe('launched sessions (the legacy tool orchestratedSessions)', () => {
  const list = [
    workspaceMaster,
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
    expect(launchedSessions(workspaceMaster, [workspaceMaster, stopped]).map((item) => item.id)).toEqual(['stopped']);
    expect(launchedSessions(workspaceMaster, [workspaceMaster, stopped], { sinceRequest: true }).map((item) => item.id)).toEqual(['stopped']);
    expect(launchedLine(stopped).text).toBe('Stopped');
    const resumed = { ...stopped, state: 'running' as const };
    expect(launchedSessions(workspaceMaster, [workspaceMaster, resumed]).map((item) => item.id)).toEqual(['stopped']);
    expect(waitingFor(workspaceMaster, [workspaceMaster, resumed]).map((item) => item.id)).toEqual(['stopped']);
  });

  it('keeps a Change Master out of the Workspace Master\'s block, but still waits for it', () => {
    const master = session('master', { messagedBy: 'orch', messagedAt: at(35), state: 'running', kind: 'workspace-master', openspec: { change: 'desk-201', stage: null } });
    expect(launchedSessions(workspaceMaster, [workspaceMaster, master]).map((item) => item.id)).toEqual([]);
    expect(launchedSessions(workspaceMaster, [workspaceMaster, master], { leads: true }).map((item) => item.id)).toEqual(['master']);
    expect(waitingFor(workspaceMaster, [workspaceMaster, master]).map((item) => item.id)).toEqual(['master']);
  });

  it('lists every session it started or messaged, needs-you first then running, failed and idle', () => {
    expect(launchedSessions(workspaceMaster, list).map((item) => item.id)).toEqual(['asks', 'busy', 'failed', 'fresh', 'old']);
    // The OpenSpec panel's narrower view: what still runs or waits, plus what it launched for the last request.
    expect(launchedSessions(workspaceMaster, list, { sinceRequest: true }).map((item) => item.id)).toEqual(['asks', 'busy', 'failed', 'fresh']);
    expect(waitingFor(workspaceMaster, list).map((item) => item.id)).toEqual(['asks', 'busy']);
  });

  it('keeps a finished session after the lead gets a new request, or messages it again', () => {
    const finished = session('finished', { launchedBy: 'orch', createdAt: at(5), messagedBy: 'orch', messagedAt: at(6), lastTurnEndedAt: at(7), updatedAt: at(7), lastResult: 'Done.' });
    const afterRequest = session('orch', { kind: 'workspace-master', requestAt: at(50) });
    expect(launchedSessions(afterRequest, [afterRequest, finished]).map((item) => item.id)).toEqual([finished.id]);
    const messagedAgain = session('orch', { kind: 'workspace-master', requestAt: at(50) });
    expect(launchedSessions(messagedAgain, [messagedAgain, finished]).map((item) => item.id)).toEqual([finished.id]);
    // It is only the last-request view that puts it away.
    expect(launchedSessions(afterRequest, [afterRequest, finished], { sinceRequest: true })).toEqual([]);
  });

  it('leaves out archived, temporary and sub-agent sessions, and the ones it did not drive', () => {
    const other = [
      workspaceMaster,
      session('kept', { launchedBy: 'orch' }),
      session('archived', { launchedBy: 'orch', archivedAt: at(36) }),
      session('temp', { messagedBy: 'orch', kind: 'temporary' }),
      session('sub', { launchedBy: 'orch', parentId: 'kept' }),
      session('stranger', { launchedBy: 'someone' }),
    ];
    expect(launchedSessions(workspaceMaster, other).map((item) => item.id)).toEqual(['kept']);
    expect(waitingFor(workspaceMaster, [...other, session('busy', { messagedBy: 'orch', state: 'running' })]).map((item) => item.id)).toEqual(['busy']);
  });

  it('keeps another workspace\'s sessions out of the lead\'s block, its count and what it waits for', () => {
    // A Workspace Master may message a session of another workspace (message_session works across workspaces, and the
    // engine records messagedBy), or start one in a multi-repo group's other repo. The two workspaces are not linked:
    // the rail never draws that session under this Master, nor reports it as one this Master waits for.
    const elsewhere = [
      workspaceMaster,
      session('other-messaged', { scopeId: 'other', messagedBy: 'orch', messagedAt: at(35), state: 'running' }),
      session('other-launched', { scopeId: 'other', launchedBy: 'orch', createdAt: at(32) }),
      session('other-master', { scopeId: 'other', kind: 'workspace-master', messagedBy: 'orch', messagedAt: at(36), state: 'running' }),
      session('own-busy', { messagedBy: 'orch', messagedAt: at(33), state: 'running' }),
      session('own', { launchedBy: 'orch', createdAt: at(31) }),
    ];
    expect(launchedSessions(workspaceMaster, elsewhere).map((item) => item.id)).toEqual(['own-busy', 'own']);
    expect(launchedSessions(workspaceMaster, elsewhere, { leads: true }).map((item) => item.id)).toEqual(['own-busy', 'own']);
    expect(launchedSessions(workspaceMaster, elsewhere, { sinceRequest: true }).map((item) => item.id)).toEqual(['own-busy', 'own']);
    expect(leadBlockRows(workspaceMaster, elsewhere).map((row) => row.session.id)).toEqual(['own-busy', 'own']);
    expect(waitingFor(workspaceMaster, elsewhere).map((item) => item.id)).toEqual(['own-busy']);
    // A Change Master's block too, and the same scope is all it takes.
    const changeMaster = session('orch', { kind: 'workspace-master', openspec: { change: 'c1', stage: null } });
    expect(leadBlockRows(changeMaster, [...elsewhere, session('cm-other', { scopeId: 'other', kind: 'workspace-master', openspec: { change: 'c2', stage: null }, messagedBy: 'orch' })]).map((row) => row.session.id)).toEqual(['own', 'own-busy']);
    expect(inLeadWorkspace(session('a', { scopeId: 'one' }), session('b', { scopeId: 'two' }))).toBe(false);
    expect(inLeadWorkspace(session('a', { scopeId: 'one' }), session('b', { scopeId: 'one' }))).toBe(true);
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
    const rail = [workspaceMaster, session('a'), session('child', { launchedBy: 'orch' }), session('b', { messagedBy: 'orch' }), session('byWork', { launchedBy: 'a' })];
    expect(nestLaunched(rail).map(({ session: item, nested }) => `${item.id}${nested ? '>' : ''}`)).toEqual(['orch', 'child>', 'a', 'byWork>', 'b']);
    // A launcher that is not in the list leaves its sessions where they are.
    expect(nestLaunched(rail.slice(1)).filter((row) => row.nested).map((row) => row.session.id)).toEqual(['byWork']);
  });
});

describe('isWorkspaceMaster', () => {
  it('is true for the Workspace Master kind and for the Workspace Master preset', () => {
    expect(isWorkspaceMaster(workspaceMaster)).toBe(true);
    expect(isWorkspaceMaster(session('p', { presetId: 'workspace-master' }))).toBe(true);
    expect(isWorkspaceMaster(session('w', { presetId: 'default' }))).toBe(false);
  });
});

describe('leads: the Workspace Master and a change\'s Change Master', () => {
  const master = session('master', { kind: 'workspace-master', openspec: { change: 'c1', stage: null } });
  const other = session('master2', { kind: 'workspace-master', openspec: { change: 'c2', stage: null } });

  it('tells the two roles apart by the change tag', () => {
    expect(leadRole(workspaceMaster)).toBe('workspace-master');
    expect(leadRole(master)).toBe('change master');
    expect(leadRole(session('stage', { openspec: { change: 'c1', stage: 'Apply' } }))).toBeNull();
    expect(leadRole(session('tagged', { kind: 'workspace-master', openspec: { change: 'c1', stage: 'Apply' } }))).toBeNull();
    expect(leadRole(session('plain'))).toBeNull();
  });

  it('finds the Workspace Master of a workspace and the Change Master of a change, never an archived or another workspace\'s', () => {
    const list = [
      session('gone', { kind: 'workspace-master', archivedAt: at(5) }),
      session('elsewhere', { kind: 'workspace-master', scopeId: 'other' }),
      master, other, workspaceMaster,
    ];
    expect(findWorkspaceMaster(list, 'scope')?.id).toBe('orch');
    expect(findWorkspaceMaster([list[0]!, list[1]!], 'scope')).toBeNull();
    expect(findChangeMaster(list, 'scope', 'c1')?.id).toBe('master');
    expect(findChangeMaster(list, 'scope', 'c2')?.id).toBe('master2');
    expect(findChangeMaster(list, 'scope', 'c3')).toBeNull();
  });

  it('calls a lead empty until the user wrote to it, and again once the view was cleared past that prompt', () => {
    expect(leadIsEmpty(null)).toBe(true);
    expect(leadIsEmpty(session('fresh', { kind: 'workspace-master' }))).toBe(true);
    const asked = session('asked', { kind: 'workspace-master', requestAt: at(30) });
    expect(leadIsEmpty(asked)).toBe(false);
    expect(leadIsEmpty(asked, null)).toBe(false);
    expect(leadIsEmpty(asked, at(40))).toBe(true);
    expect(leadIsEmpty(asked, at(20))).toBe(false);
  });

});

describe('parentOf (Back to Workspace Master)', () => {
  const byPreset = session('lead', { presetId: 'workspace-master' });
  const work = session('work');
  const all = [workspaceMaster, byPreset, work];

  it('finds the Workspace Master that started the session', () => {
    expect(parentOf(session('c', { launchedBy: 'orch' }), all)).toEqual({ session: workspaceMaster, workspaceMaster: true });
    expect(parentOf(session('c', { launchedBy: 'lead' }), all)).toEqual({ session: byPreset, workspaceMaster: true });
  });

  it('names a plain session that started it as not a Workspace Master', () => {
    expect(parentOf(session('c', { launchedBy: 'work' }), all)).toEqual({ session: work, workspaceMaster: false });
  });

  it('falls back to the Workspace Master that messaged it', () => {
    expect(parentOf(session('c', { messagedBy: 'orch' }), all)?.session.id).toBe('orch');
    expect(parentOf(session('c', { launchedBy: 'gone', messagedBy: 'orch' }), all)?.session.id).toBe('orch');
  });

  it('does not give the Workspace Master a Back link when a worker messages it', () => {
    const worker = session('worker', { launchedBy: 'orch' });
    expect(parentOf({ ...workspaceMaster, messagedBy: worker.id }, [...all, worker])).toBeNull();
  });

  it('still links a Change Master back to the Workspace Master that messaged it', () => {
    const master = session('master', { kind: 'workspace-master', openspec: { change: 'c1', stage: null }, messagedBy: 'orch' });
    expect(parentOf(master, all)?.session).toBe(workspaceMaster);
  });

  it('is null with no parent, a missing one, or itself', () => {
    expect(parentOf(session('c'), all)).toBeNull();
    expect(parentOf(session('c', { launchedBy: 'gone' }), all)).toBeNull();
    expect(parentOf(session('orch', { launchedBy: 'orch' }), [session('orch', { launchedBy: 'orch' })])).toBeNull();
  });
});

describe('leadBackOf (Back to the lead)', () => {
  const changeMaster = session('cm', { kind: 'workspace-master', openspec: { change: 'c1', stage: null } });
  const all = [workspaceMaster, changeMaster];

  it('keeps the lead a session-block click came from, even when the session has no parent or another parent', () => {
    expect(leadBackOf(session('c', { messagedBy: 'orch' }), all, workspaceMaster)).toEqual({ session: workspaceMaster, role: 'workspace-master', fromCard: true });
    expect(leadBackOf(session('c'), all, workspaceMaster)).toEqual({ session: workspaceMaster, role: 'workspace-master', fromCard: true });
    expect(leadBackOf(session('c', { launchedBy: 'cm' }), all, workspaceMaster)).toEqual({ session: workspaceMaster, role: 'workspace-master', fromCard: true });
    expect(leadBackOf(session('c', { launchedBy: 'cm' }), all, changeMaster)).toEqual({ session: changeMaster, role: 'change master', fromCard: true });
  });

  it('falls back to the session\'s lead parent when the click did not come from a lead session', () => {
    expect(leadBackOf(session('c', { launchedBy: 'orch' }), all, null)).toEqual({ session: workspaceMaster, role: 'workspace-master', fromCard: false });
    expect(leadBackOf(session('c', { launchedBy: 'cm' }), all, null)).toEqual({ session: changeMaster, role: 'change master', fromCard: false });
    expect(leadBackOf(session('c', { messagedBy: 'orch' }), all, session('plain'))).toEqual({ session: workspaceMaster, role: 'workspace-master', fromCard: false });
  });

  it('is null with no lead parent and no lead click, and ignores a non-lead click when the parent is a lead', () => {
    expect(leadBackOf(session('c'), all, null)).toBeNull();
    expect(leadBackOf(session('c', { launchedBy: 'plain' }), [...all, session('plain')], null)).toBeNull();
    expect(leadBackOf(session('c', { launchedBy: 'orch' }), all, session('plain'))).toMatchObject({ fromCard: false });
  });
});

it('nests the sessions a preset Workspace Master started under it', () => {
  const lead = session('lead', { presetId: 'workspace-master' });
  const rows = nestLaunched([lead, session('a'), session('child', { launchedBy: 'lead' })]);
  expect(rows.map((row) => [row.session.id, row.nested])).toEqual([['lead', false], ['child', true], ['a', false]]);
});

describe('nestLaunched: sub-agents', () => {
  it('knows nothing of sub-agents: only `launchedBy` nests, and a `parentId` alone leaves a session where it is', () => {
    const rows = nestLaunched([session('parent'), session('started', { launchedBy: 'parent' }), session('worker', { parentId: 'parent' })]);
    expect(rows.map((row) => `${row.session.id}${row.nested ? '>' : ''}`)).toEqual(['parent', 'started>', 'worker']);
  });
});

describe('subagentsOf (what the thread and Delete history count)', () => {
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

describe('subagentActivityBySpawner (the mark on the spawner\'s row)', () => {
  const child = (id: string, over: Partial<SessionSummary> = {}) => session(id, { parentId: 'parent', ...over });

  it('counts the sub-agents that work, and the ones that wait for the user, per spawner', () => {
    const map = subagentActivityBySpawner([
      session('parent'), child('a', { state: 'running' }), child('b', { state: 'running' }), child('c', { state: 'needs' }),
      child('asks', { state: 'running', hasQuestions: true }), session('other'), session('o-child', { parentId: 'other', state: 'running' }),
    ]);
    expect(map.get('parent')).toEqual({ running: 2, needs: 2 });
    expect(map.get('other')).toEqual({ running: 1, needs: 0 });
  });

  it('has no entry once every sub-agent is done, failed or archived, so the row shows nothing', () => {
    const map = subagentActivityBySpawner([
      session('parent'), child('done', { state: 'idle' }), child('failed', { state: 'error' }), child('stopped', { state: 'interrupted' }),
      child('gone', { state: 'running', archivedAt: at(20) }), session('launched', { launchedBy: 'parent', state: 'running' }),
    ]);
    expect(map.has('parent')).toBe(false);
  });
});

describe('leadBlockRows (the block under a lead\'s card)', () => {
  it('lists a Change Master\'s rows in stage order, all at one indentation (no nested follow-up stages)', () => {
    const master = session('m', { kind: 'workspace-master', openspec: { change: 'c', stage: null } });
    const tagged = (id: string, stage: string, minute: number) => session(id, { launchedBy: 'm', createdAt: at(minute), openspec: { change: 'c', stage } });
    const ids = (items: SessionSummary[]) => leadBlockRows(master, [master, ...items]).map((row) => row.session.id);
    expect(ids([tagged('cr', 'Code review', 3), tagged('apply', 'Apply', 1), tagged('rev', 'Review', 2)])).toEqual(['rev', 'apply', 'cr']);
    // E2E Validation follows Apply like Code review, and is listed before it.
    expect(ids([tagged('co', 'Code quality', 4), tagged('e2e', 'E2E Validation', 3), tagged('apply', 'Apply', 1), tagged('rev', 'Review', 2)]))
      .toEqual(['rev', 'apply', 'e2e', 'co']);
    expect(ids([tagged('prop', 'Propose', 1), tagged('rev', 'Review', 2)])).toEqual(['prop', 'rev']);
  });

  const lead = session('orch', { kind: 'workspace-master', requestAt: at(30) });
  const stage = session('stage', { launchedBy: 'orch', createdAt: at(10) });
  const ownWorker = session('own', { parentId: 'orch', createdAt: at(12) });
  const stageWorker = session('stage-worker', { parentId: 'stage', createdAt: at(13) });

  it('lists what the lead launched, and never its sub-agents', () => {
    const rows = leadBlockRows(lead, [lead, stage, ownWorker, stageWorker, session('mine')]);
    expect(rows).toEqual([{ session: stage }]);
    expect(launchedSessions(lead, [lead, stage, ownWorker, stageWorker]).map((item) => item.id)).toEqual(['stage']);
  });
});

describe('contactTitle (in contact with the lead)', () => {
  it('is empty without engine contact and names the lead role when there is', () => {
    const lead = session('o1', { kind: 'workspace-master', title: 'Workspace Master' });
    expect(contactTitle(session('a', { launchedBy: 'o1' }), [lead])).toBe('');
    expect(contactTitle(session('a', { launchedBy: 'o1', contact: { with: 'o1', reason: 'waiting' } }), [lead])).toMatch(/Workspace Master: it is waiting/);
    const master = session('m1', { kind: 'workspace-master', openspec: { change: 'c', stage: null } as never });
    expect(contactTitle(session('b', { launchedBy: 'm1', contact: { with: 'm1', reason: 'question' } }), [master])).toMatch(/Change Master: a question/);
    expect(contactTitle(session('c', { contact: { with: 'gone', reason: 'unread' } }), [])).toMatch(/the Workspace Master: a message/);
  });
});

describe('failure visibility', () => {
  it('names the lead that was told, and the engine retry', () => {
    const master = session('m1', { kind: 'workspace-master', openspec: { change: 'c', stage: null } });
    expect(contactTitle(session('a', { contact: { with: 'm1', reason: 'failed' } }), [master])).toMatch(/failed and the Change Master was told/);
    expect(contactTitle(session('a', { contact: { with: 'm1', reason: 'retrying' } }), [master])).toMatch(/Change Master is retrying/);
    expect(recoveryLabel(session('a'), [])).toBeNull();
    expect(recoveryLabel(session('a', { recovery: { phase: 'retrying', attempt: 2, max: 3 } }), [])?.label).toBe('retrying 2/3');
    const told = recoveryLabel(session('a', { state: 'error', recovery: { phase: 'notified', lead: 'm1', recoveries: 1, cap: 3 } }), [master]);
    expect(told?.label).toBe('Change Master told');
    expect(told?.title).toMatch(/1 of 3 recoveries used/);
  });
});

describe('inStageOrder', () => {
  it('lists a Change Master\'s sessions in OpenSpec order, the newest run of a stage first', () => {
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

describe('a turn held by a wait on another session', () => {
  it('names the session and, when the agent gave one, the reason it blocks', () => {
    const waiting = { sessionId: 'dev', title: 'Developer', until: 'idle' as const, reason: 'the report it must quote', since: at(1) };
    expect(blockingWaitText(session('orch', { waiting }))).toBe('Waiting on Developer — the report it must quote');
    // The turn strip has one short line: it names the session only.
    expect(blockingWaitText(session('orch', { waiting }), false)).toBe('Waiting on Developer');
    expect(blockingWaitText(session('orch', { waiting: { sessionId: 'dev', title: 'Developer', until: 'idle', since: at(1) } }))).toBe('Waiting on Developer');
    expect(blockingWaitText(session('orch'))).toBe('');
  });
});

describe('clearing a lead history in place', () => {
  it('says the lead stays in the sidebar and starts a fresh conversation next', () => {
    const idle = session('wm', { kind: 'workspace-master' });
    expect(leadClearNote(idle, 'workspace-master')).toContain('the Workspace Master stays in the sidebar');
    expect(leadClearNote(idle, 'workspace-master')).toContain('its own cost and tokens reset');
    expect(leadClearNote(idle, 'workspace-master')).not.toContain('spend stays in the change');
    expect(leadClearNote(idle, 'workspace-master')).toContain('The next message starts a fresh conversation');
    const running = session('cm', { kind: 'workspace-master', state: 'running', openspec: { change: 'harden-auth', stage: null } });
    expect(leadClearNote(running, 'change master')).toContain('the running turn is stopped');
    expect(leadClearNote(running, 'change master')).toContain('the Change Master stays in the sidebar');
    expect(leadClearNote(running, 'change master')).toContain('while its spend stays in the change\'s total');
  });

  it('clears in place from both Clear dialogs and the store, never deleting or re-creating the lead', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
    const chat = read('./components/ChatView.svelte');
    const rail = read('./components/ScopeRail.svelte');
    const dialog = read('./components/ClearSessionDialog.svelte');
    const store = read('./store.svelte.ts');
    expect(store).toContain('api.post(`/api/sessions/${id}/clear-history`');
    expect(store).not.toContain('/forget');
    // Both the chat menu and the rail lead card clear a lead's history in place, never forgetting or reopening it.
    expect(chat).toMatch(/if \(role\) \{\s*await store\.clearHistory\(session\.id\);/);
    expect(chat).not.toContain('forgetSession');
    expect(chat).not.toContain('openChangeMaster');
    expect(rail).toMatch(/await store\.clearHistory\(target\.id\)/);
    expect(rail).not.toContain('forgetSession');
    expect(rail).not.toContain('openChangeMaster');
    // The dialog's note is the lead's in-place clear, not the old "fresh lead opens" text.
    expect(dialog).toContain('{historyNote}');
    expect(dialog).not.toContain('forgetNote');
  });
});
