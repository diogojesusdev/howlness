import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildReport } from '../../src/features/openspec/report.js';
import type { ChangeReport, Scope, SessionSummary } from '@howlness/protocol';
import { createCustomTools, type OpenSpecBridge, type ToolHost } from '../../src/pi/tools.js';
import { changeDigest, storeDigest } from '../../src/features/openspec/digest.js';
import { APP_MESSAGE_PREFIX, changeMasterInstruction, openspecGuidance, openspecStoreNote, workspaceMasterInstruction } from '../../src/features/openspec/prompt.js';
import { StageRunner, type CodeReading, type RunnerDeps } from '../../src/features/openspec/runner.js';
import { CHECKS_STAGE, type SkillLike } from '../../src/features/openspec/stages.js';
import { writeRun } from '../../src/features/openspec/codeState.js';
import { readSchema } from '../../src/features/openspec/schema.js';
import { OpenSpecState } from '../../src/features/openspec/state.js';
import { openspecBridge, reportContribution, SECOND_STAGE, TurnTracker } from '../../src/features/openspec/tools.js';
import { childReport, lastAssistantText, turnItems } from '../../src/coordination.js';
import { listChanges } from '../../src/features/openspec/changes.js';
import { removeTempDir, tempDir } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

type CreateInput = Parameters<RunnerDeps['sessions']['create']>[0];

const NOW = '2026-12-08T12:00:00.000Z';

/** Folders the tests made. Tests of this file run at the same time, so they are removed when all are done. */
const made: string[] = [];
const keep = (dir: string): string => { made.push(dir); return dir; };
afterAll(() => { for (const dir of made) removeTempDir(dir); });

/** Gives a list a test shares with its runner new content. */
const refill = <T>(list: T[], next: T[]): void => { list.splice(0, list.length, ...next); };

/** One test's own store, state and runner: nothing here is shared, so the tests can run at the same time. */
function setup() {
  const root = keep(copyFixture('tdd-store'));
  const stateDir = keep(tempDir('openspec-orch-state-'));
  const scope: Scope = {
    id: 'scope_orch', kind: 'folder', label: 'store', path: root, addedAt: '2026-12-01T00:00:00Z',
    openspec: { root, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null },
  };
  const summary = (input: Partial<SessionSummary> & { id: string }): SessionSummary => ({
    scopeId: scope.id, title: input.id, kind: 'work', state: 'idle', createdAt: '2026-12-08T09:00:00Z', updatedAt: '2026-12-08T10:00:00Z',
    cwd: root, costUsd: 0, tokens: 0, ...input,
  });
  const sessions: SessionSummary[] = [];
  const created: CreateInput[] = [];
  const code: CodeReading[] = [];
  const skills: SkillLike[] = [];
  const presetSkills: string[] = [];
  const state = new OpenSpecState({ dir: () => stateDir });
  const fake = {
    summaries: (scopeId?: string) => sessions.filter((session) => !scopeId || session.scopeId === scopeId),
    create: async (input: CreateInput) => {
      created.push(input);
      const made = summary({
        id: `s${created.length}`, title: input.title, kind: input.kind ?? 'work', state: input.prompt ? 'running' : 'idle',
        presetId: input.presetId ?? null, launchedBy: input.launchedBy ?? null, skills: input.skills,
        openspec: input.openspec ? { change: input.openspec.change, stage: input.openspec.stage ?? null, ...(input.openspec.checks ? { checks: input.openspec.checks } : {}) } : null,
      });
      sessions.push(made);
      return { record: {} as never, summary: made };
    },
  };
  /** What the runner asked the archive to do, as `[sessionId, archived]`. */
  const archived: [string, boolean][] = [];
  const runner = new StageRunner({
    sessions: fake as unknown as RunnerDeps['sessions'],
    state,
    // The rail's own reversible archive, as the engine passes it.
    archive: (id, archived_) => {
      const target = sessions.find((session) => session.id === id);
      if (target) target.archivedAt = archived_ ? NOW : undefined;
      archived.push([id, archived_]);
    },
    settings: { get: () => ({ defaultPresetId: null }) } as unknown as RunnerDeps['settings'],
    skills: () => skills,
    presetSkills: () => presetSkills,
    configure: async (id, patch) => {
      const target = sessions.find((session) => session.id === id);
      if (target && patch.skills) target.skills = patch.skills;
      return target;
    },
    branch: async () => 'main',
    codeChanges: async () => code,
    envFolder: (scopeId, change) => path.join(stateDir, 'env', scopeId, change),
    reviewFolder: (scopeId, change) => path.join(stateDir, 'reviews', scopeId, change),
  });
  const schema = () => readSchema(root);

  /** harden-auth with a closed review gate: verdict REVISE and no task ticked yet. */
  function closeReviewGate(): void {
    const dir = path.join(root, 'openspec/changes/harden-auth');
    const tasks = path.join(dir, 'tasks.md');
    fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace(/\[x\]/gi, '[ ]'));
    fs.writeFileSync(path.join(dir, 'review.md'), '# Review\n\n1. (blocking) No rollback plan.\n\nVERDICT: REVISE\nCHANGES_APPLIED: n/a\n');
  }

  function bridge(sessionId = 'orch', change: string | null = 'harden-auth', turns = new TurnTracker()): { bridge: OpenSpecBridge; turns: TurnTracker } {
    turns.started(sessionId, 'run-1');
    return { bridge: openspecBridge({ runner, turns, scope: () => scope, sessionId, change }), turns };
  }
  return { root, stateDir, scope, sessions, created, code, skills, presetSkills, state, archived, runner, summary, schema, closeReviewGate, bridge };
}

describe.concurrent('the openspec_status digest', () => {
  it('describes one change: step, tasks, review, next, stages, checks, open tasks and sessions', async () => {
    const { root, stateDir, scope, sessions, code, runner, summary, schema } = setup();
    sessions.push(
      summary({ id: 'orch', kind: 'workspace-master', openspec: { change: 'harden-auth', stage: null } }),
      summary({ id: 'cr1', title: 'Code review · harden-auth', openspec: { change: 'harden-auth', stage: 'Code review' }, updatedAt: '2026-12-08T10:00:00Z', launchedBy: 'orch' }),
      summary({ id: 'ap1', title: 'Apply · harden-auth', state: 'running', hasQuestions: true, openspec: { change: 'harden-auth', stage: 'Apply' } }),
    );
    refill(code, [{ name: 'store', changedAt: '2026-12-08T11:00:00.000Z', what: 'src/app.ts', error: null, ms: Date.parse('2026-12-08T11:00:00Z') }]);
    writeRun(path.join(stateDir, 'reviews', scope.id, 'harden-auth'), {
      sessionId: 'chk1', stage: 'Code security', startedAt: '2026-12-08T11:20:00Z', endedAt: '2026-12-08T11:30:00Z',
      status: 'findings', counts: { high: 1, medium: 0, low: 2 }, code: [], report: 'checks-20261208-1130.md',
    }, 'chk1-code-security');
    const detail = await runner.detail(scope, root, schema(), 'harden-auth');
    const checks = await runner.checks(scope, root, schema(), 'harden-auth');
    const text = changeDigest({ detail, checks: checks.checks, code: checks.code, self: 'orch', now: new Date(NOW) });
    expect(text).toContain('## OpenSpec change `harden-auth` · Harden authentication');
    expect(text).toContain('Read 2026-12-08 12:00 UTC.');
    expect(text).toContain('Step: Apply (');
    expect(text).toContain('tasks 3/7');
    expect(text).toMatch(/review\.md: APPROVE_WITH_CHANGES, changes applied: yes \(passes: Apply is allowed\)/);
    expect(text).toContain('Stages running: Apply (waits for the user)');
    expect(text).toMatch(/Stages that can start: .*Code review/);
    expect(text).toContain('- Code review: OUT OF DATE (the code changed 2026-12-08 11:00, after the run at 2026-12-08 10:00)');
    expect(text).toContain('- Code quality: never run');
    // A check of a Checks run: its record says when it ran and what it found.
    expect(text).toContain('- Code security: up to date (ran 2026-12-08 11:30); last result: Findings (1 high, 0 medium, 2 low), report checks-20261208-1130.md');
    expect(text).toMatch(/Open tasks \(4\): /);
    expect(text).toContain('Sessions (3), 1 waiting for the user:');
    expect(text).toContain('- `orch` · Change Master · "orch" · idle · updated 2026-12-08 10:00 · this is you');
    expect(text).toContain('- `cr1` · Code review · "Code review · harden-auth" · idle · updated 2026-12-08 10:00 · started by you');
    expect(text).toContain('- `ap1` · Apply · "Apply · harden-auth" · waits for the user');
  });

  it('lists every change of the store in one line each', async () => {
    const { root, scope, sessions, runner, summary, schema } = setup();
    sessions.push(summary({ id: 'ap1', state: 'running', openspec: { change: 'harden-auth', stage: 'Apply' } }));
    const text = storeDigest({
      label: 'store "fixture-store"', schema: 'tdd-workflow', changes: (await listChanges(root, schema())).changes,
      sessionsOf: (name) => runner.changeSessions(scope.id, name),
    });
    expect(text).toMatch(/^OpenSpec store "fixture-store" \(schema tdd-workflow\): 2 active changes\./);
    expect(text).toMatch(/- `harden-auth` · Apply \(.*\) · tasks 3\/7 · review APPROVE_WITH_CHANGES \(passes\) · running: Apply · 1 session/);
    expect(text).toMatch(/- `add-dark-mode` · Propose .* · 0 sessions/);
  });

  it('says what waits for the user, a sub-agent\'s approval included, and what the Change Master said last', async () => {
    const { scope, sessions, runner, summary } = setup();
    sessions.push(summary({ id: 'cm', kind: 'workspace-master', state: 'idle', lastResult: 'Written and tested; two pull requests are open.', openspec: { change: 'harden-auth', stage: null } }));
    const master = openspecBridge({
      runner, turns: new TurnTracker(), scope: () => scope, sessionId: 'wm', change: null, lead: 'workspace-master',
      asks: (_scope, change) => (change === 'harden-auth' ? ['Apply\'s sub-agent "Developer" needs approval to use bash: npm test'] : []),
    });
    const text = await master.status({ change: '*' });
    expect(text).toContain('Waiting for the user: Apply\'s sub-agent "Developer" needs approval to use bash: npm test');
    expect(text).toContain('Waiting for the user: nothing');
    expect(text).toMatch(/Its Change Master said.*"Written and tested; two pull requests are open\."/);
    expect(text).toMatch(/ {2}Next: /);
    expect(await master.status({ change: 'harden-auth' })).toContain('Waiting for the user: Apply\'s sub-agent');
  });

  it('saves the same dated facts the single-change tool returned, never a workspace overview', async () => {
    const { scope, root, runner, schema } = setup();
    const detail = await runner.detail(scope, root, schema(), 'harden-auth');
    const report = buildReport({ detail, branch: 'change/harden-auth', repos: [], checks: [] });
    const saved: ChangeReport[] = [];
    const tools = openspecBridge({
      runner, turns: new TurnTracker(), scope: () => scope, sessionId: 'wm', change: 'harden-auth',
      report: async () => report, saveStatus: (value) => saved.push(value),
    });
    await tools.status({ change: '*' });
    expect(saved).toEqual([]);
    expect(await tools.status({})).toContain(report.headline.text);
    expect(saved).toEqual([report]);
  });

  it('answers through the bridge for the tagged change, "*" and an unknown change', async () => {
    const { scope, runner, bridge } = setup();
    const { bridge: tools } = bridge();
    expect(await tools.status({})).toContain('## OpenSpec change `harden-auth`');
    expect(await tools.status({ change: '*' })).toContain('2 active changes');
    expect(await tools.status({ change: 'nope' })).toBe('No change named "nope". Active changes: add-dark-mode, harden-auth.');
    const untagged = openspecBridge({ runner, turns: new TurnTracker(), scope: () => scope, sessionId: 'x', change: null });
    expect(await untagged.status({})).toContain('2 active changes');
  });
});

describe.concurrent('openspec_new_change', () => {
  it('creates the folder with the Jira key in front, and its Change Master, but starts no stage', async () => {
    const { root, created, bridge } = setup();
    const { bridge: tools } = bridge('root', null);
    const text = await tools.newChange!({ description: 'Add rate limiting to login', jiraKey: 'PROJ-123456' });
    expect(text).toMatch(/^Created change "proj-123456-add-rate-limiting-to-login" and its Change Master \(session s1\)/);
    expect(fs.existsSync(path.join(root, 'openspec/changes/proj-123456-add-rate-limiting-to-login/.openspec.yaml'))).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ kind: 'workspace-master', openspec: { change: 'proj-123456-add-rate-limiting-to-login', stage: null } });
  });

  it('names a change from its description alone, adds a suffix when the name is taken, and refuses a bad Jira key or an empty description', async () => {
    const { bridge } = setup();
    const { bridge: tools } = bridge('root', null);
    expect(await tools.newChange!({ description: 'Harden authentication' })).toMatch(/^Created change "harden-authentication"/);
    expect(await tools.newChange!({ description: 'Harden authentication' })).toMatch(/^Created change "harden-authentication-2"/);
    expect(await tools.newChange!({ description: 'x', jiraKey: 'not a key' })).toMatch(/^Not created: "not a key" is not a Jira key/);
    expect(await tools.newChange!({ description: '  ' })).toMatch(/^Not created: say what/);
    expect(await tools.newChange!({ description: 'x', id: 'harden-auth' })).toMatch(/^Not created: /);
  });

  it('is offered as a PI tool that calls the bridge', async () => {
    const calls: unknown[] = [];
    const host = {
      askUser: async () => ({ text: '', images: [] }),
      suggestNextSteps: () => undefined,
      linkSessions: () => undefined,
      spawnSubagent: async () => ({ childId: '', ok: true, text: '' }),
      openspec: {
        change: null,
        stages: ['Propose'],
        status: async () => '',
        runStage: async () => '',
        newChange: async (input) => { calls.push(input); return 'made'; },
      } satisfies OpenSpecBridge,
    } satisfies ToolHost;
    const tool = createCustomTools(host).find((item) => item.name === 'openspec_new_change')!;
    const result = await tool.execute('c1', { description: 'D', jiraKey: 'PROJ-1' }, undefined, undefined, undefined as never);
    expect(result.content[0]).toEqual({ type: 'text', text: 'made' });
    expect(calls).toEqual([{ description: 'D', jiraKey: 'PROJ-1', id: undefined }]);
  });
});

describe.concurrent('openspec_run_stage', () => {
  it('starts the stage tagged with the change, launched by the caller, with notes but no title', async () => {
    const { created, bridge } = setup();
    const { bridge: tools } = bridge();
    const text = await tools.runStage({ stage: 'review', name: 'Review: after the fix', notes: 'Look at the reset flow.' });
    expect(text).toMatch(/^Started Review for harden-auth as session s1\..*End your turn now/s);
    expect(created[0]).toMatchObject({ launchedBy: 'orch', openspec: { change: 'harden-auth', stage: 'Review' } });
    expect(created[0]).not.toHaveProperty('title');
    expect(created[0]!.prompt).toMatch(/Notes from the Change Master:\nLook at the reset flow\.$/);
  });

  it('runs the picked checks in one Checks session, and asks for the checks when none are named', async () => {
    const { created, bridge } = setup();
    const { bridge: tools } = bridge();
    expect(await tools.runStage({ stage: 'Checks', name: 'x' })).toMatch(/^Not started: name the checks to run in `checks`\. Checks: .*Code security/);
    const text = await tools.runStage({ stage: 'Checks', name: 'Checks', checks: ['code-security', 'Code review'], notes: 'Only the auth module.' });
    expect(text).toMatch(/^Started a Checks session for harden-auth \(session s1\) running Code review, Code security in parallel\./);
    expect(text).toMatch(/checks change nothing/);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ launchedBy: 'orch', presetId: 'checker', openspec: { change: 'harden-auth', stage: CHECKS_STAGE, checks: ['Code review', 'Code security'] } });
    expect(created[0]!.prompt).toMatch(/Notes from the Change Master:\nOnly the auth module\.$/);
  });

  it('returns the gate text when the review does not pass, and the clash text when the stage runs', async () => {
    const { sessions, created, summary, closeReviewGate, bridge } = setup();
    closeReviewGate();
    const { bridge: tools } = bridge();
    expect(await tools.runStage({ stage: 'Apply', name: 'Apply it' }))
      .toBe('Not started: Apply cannot start yet: the review verdict is REVISE: fix the findings and run Review again.');
    sessions.push(summary({ id: 'busy', state: 'running', openspec: { change: 'harden-auth', stage: 'Review' } }));
    expect(await tools.runStage({ stage: 'Review', name: 'Review again' })).toBe('Not started: Review is already running for this change. Wait for it, or open its session.');
    expect(created).toHaveLength(0);
  });

  it('uses the coordination gate: Update change right after the design, which the button does not allow', async () => {
    const { root, scope, runner, schema, bridge } = setup();
    const status = await runner.start(scope, root, schema(), 'add-dark-mode', 'Update change').then(() => 200, (error: { status?: number }) => error.status);
    expect(status).toBe(409);
    const { bridge: tools } = bridge('orch', 'add-dark-mode');
    expect(await tools.runStage({ stage: 'Update change', name: 'Fix the design' })).toMatch(/^Started Update change for add-dark-mode/);
  });

  it('starts one stage per turn and requires a known stage and change', async () => {
    const { scope, runner, bridge } = setup();
    const { bridge: tools, turns } = bridge();
    expect(await tools.runStage({ stage: 'Deploy', name: 'x' })).toMatch(/^Not started: "Deploy" is not a stage\. Stages: Propose, Review, Open PR, Apply/);
    expect(await tools.runStage({ stage: 'Code review', name: 'x', change: 'nope' })).toMatch(/^Not started: No change named "nope"/);
    expect(await tools.runStage({ stage: 'Code review', name: 'Review the code' })).toMatch(/^Started/);
    expect(await tools.runStage({ stage: 'Code quality', name: 'Quality' })).toBe(SECOND_STAGE);
    turns.started('orch', 'run-2');
    // Checks never wait for each other: a second one starts beside the first in the next turn.
    expect(await tools.runStage({ stage: 'Code quality', name: 'Quality' })).toMatch(/^Started a Checks session for harden-auth \(session s2\) running Code quality/);
    const untagged = openspecBridge({ runner, turns: new TurnTracker(), scope: () => scope, sessionId: 'y', change: null });
    expect(await untagged.runStage({ stage: 'Review', name: 'x' })).toMatch(/say which change/);
  });

  it('starts only one of two calls made in parallel in the same turn, and a refused call frees the turn', async () => {
    const { created, bridge } = setup();
    const { bridge: tools } = bridge();
    const results = await Promise.all([
      tools.runStage({ stage: 'Code review', name: 'Review A' }),
      tools.runStage({ stage: 'Code quality', name: 'Quality B' }),
    ]);
    expect(results.filter((text) => text.startsWith('Started'))).toHaveLength(1);
    expect(results).toContain(SECOND_STAGE);
    expect(created).toHaveLength(1);

    const { bridge: other } = bridge('orch2', 'add-dark-mode');
    expect(await other.runStage({ stage: 'Apply', name: 'Too early' })).toMatch(/^Not started: Apply cannot start yet/);
    expect(await other.runStage({ stage: 'Review', name: 'Review it' })).toMatch(/^Started Review for add-dark-mode/);
  });

  it('is offered as two PI tools that call the bridge', async () => {
    const calls: unknown[] = [];
    const host = {
      askUser: async () => ({ text: '', images: [] }),
      suggestNextSteps: () => undefined,
      linkSessions: () => undefined,
      spawnSubagent: async () => ({ childId: '', ok: true, text: '' }),
      openspec: {
        change: 'harden-auth',
        stages: ['Review', 'Apply'],
        status: async (input) => { calls.push(['status', input]); return 'digest'; },
        runStage: async (input) => { calls.push(['run', input]); return 'started'; },
      } satisfies OpenSpecBridge,
    } satisfies ToolHost;
    const tools = createCustomTools(host);
    expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(['openspec_status', 'openspec_run_stage']));
    const run = tools.find((tool) => tool.name === 'openspec_run_stage')!;
    expect(JSON.stringify(run.parameters)).toContain('"enum":["Review","Apply"]');
    const result = await run.execute('c1', { stage: 'Apply', name: 'Apply: N1', notes: 'n' }, undefined, undefined, undefined as never);
    expect(result.content[0]).toEqual({ type: 'text', text: 'started' });
    await tools.find((tool) => tool.name === 'openspec_status')!.execute('c2', {}, undefined, undefined, undefined as never);
    expect(calls).toEqual([['run', { stage: 'Apply', notes: 'n', change: undefined }], ['status', { change: undefined }]]);
    const plain = createCustomTools({ ...host, openspec: undefined });
    expect(plain.map((tool) => tool.name)).not.toContain('openspec_status');
  });
});

describe.concurrent('the Change Master', () => {
  it('pre-selects the repo\'s openspec skill when it exists, keeps preset skills, and ignores a disabled one', async () => {
    const { root, scope, sessions, created, skills, presetSkills, runner, schema } = setup();
    refill(skills, [{ name: 'openspec', origin: 'project' }, { name: 'openspec-apply-change', origin: 'project' }]);
    refill(presetSkills, ['ui-check']);
    await runner.changeMaster(scope, root, schema(), 'harden-auth');
    expect(created[0]).toMatchObject({ kind: 'workspace-master', presetId: 'workspace-master', skills: ['ui-check', 'openspec'] });

    refill(skills, [{ name: 'openspec-apply-change', origin: 'project' }]);
    refill(presetSkills, []);
    await runner.changeMaster(scope, root, schema(), 'add-dark-mode');
    expect(created[1]!.skills).toEqual([]);

    refill(skills, [{ name: 'openspec', origin: 'project', disabled: true }]);
    sessions.length = 0;
    created.length = 0;
    await runner.changeMaster(scope, root, schema(), 'harden-auth');
    expect(created[0]!.skills).toEqual([]);
  });

  it('gives the default openspec skill to an existing Change Master without skills, but never overrides a chosen set', async () => {
    const { root, scope, sessions, created, skills, runner, schema } = setup();
    await runner.changeMaster(scope, root, schema(), 'harden-auth');
    expect(created[0]!.skills).toEqual([]);
    refill(skills, [{ name: 'openspec', origin: 'project' }]);
    const opened = await runner.changeMaster(scope, root, schema(), 'harden-auth');
    expect(created).toHaveLength(1);
    expect(opened).toMatchObject({ created: false, session: { id: 's1', skills: ['openspec'] } });
    expect(sessions.find((session) => session.id === 's1')!.skills).toEqual(['openspec']);
    // A skill the user picked (or unticked) stays: a non-empty set is left alone.
    sessions.find((session) => session.id === 's1')!.skills = ['ui-check'];
    await runner.changeMaster(scope, root, schema(), 'harden-auth');
    expect(sessions.find((session) => session.id === 's1')!.skills).toEqual(['ui-check']);
  });

  it('starts one Change Master per change, tagged without a stage, and reopens it afterwards', async () => {
    const { root, scope, sessions, created, archived, runner, schema } = setup();
    const first = await runner.changeMaster(scope, root, schema(), 'harden-auth');
    expect(first.created).toBe(true);
    expect(created[0]).toMatchObject({ title: 'Change Master · harden-auth', kind: 'workspace-master', presetId: 'workspace-master', openspec: { change: 'harden-auth', stage: null }, mcp: ['jira'] });
    expect(created[0]!.prompt).toBeUndefined();
    const again = await runner.changeMaster(scope, root, schema(), 'harden-auth', { prompt: 'Status?' });
    expect(again).toEqual({ session: first.session, created: false });
    expect(created).toHaveLength(1);
    // It thinks about the change; it does not count as work on a step.
    sessions[0]!.state = 'running';
    expect((await runner.detail(scope, root, schema(), 'harden-auth')).activity).toEqual([]);
    // An archived change has a Change Master too (ADR-0024), found by its folder id or by its name; its stages stay closed.
    const archivedOpen = await runner.changeMaster(scope, root, schema(), '2026-11-30-add-profile-photo');
    expect(archivedOpen.created).toBe(true);
    expect(archivedOpen.session).toMatchObject({ title: 'Change Master · add-profile-photo', kind: 'workspace-master', presetId: 'workspace-master', openspec: { change: 'add-profile-photo', stage: null } });
    expect(created[1]).toMatchObject({ title: 'Change Master · add-profile-photo', mcp: ['jira'], openspec: { change: 'add-profile-photo', stage: null } });
    expect(archivedOpen.session.archivedAt ?? null).toBeNull();
    expect(await runner.changeMaster(scope, root, schema(), 'add-profile-photo')).toEqual({ session: archivedOpen.session, created: false });
    expect(await runner.detail(scope, root, schema(), 'add-profile-photo')).toMatchObject({ archived: true, name: 'add-profile-photo' });
    await expect(runner.start(scope, root, schema(), 'add-profile-photo', 'Propose')).rejects.toMatchObject({ status: 409, message: /archived/ });
  });

  it('never makes two when two callers ask at once', async () => {
    const { root, scope, created, runner, schema } = setup();
    const [a, b] = await Promise.all([
      runner.changeMaster(scope, root, schema(), 'harden-auth'),
      runner.changeMaster(scope, root, schema(), 'harden-auth'),
    ]);
    expect(created).toHaveLength(1);
    expect(a.session.id).toBe(b.session.id);
    expect([a.created, b.created].sort()).toEqual([false, true]);
  });

  it('never archives a Change Master with its change, and brings back one already archived', async () => {
    const { root, scope, sessions, state, archived, summary, schema } = setup();
    const calls: [string, boolean][] = [];
    const archive = (id: string, archived: boolean): void => {
      const target = sessions.find((session) => session.id === id)!;
      calls.push([id, archived]);
      target.archivedAt = archived ? NOW : undefined;
    };
    const fake = {
      summaries: (scopeId?: string) => sessions.filter((session) => !scopeId || session.scopeId === scopeId),
      create: async () => { throw new Error('a restored Change Master is not a new session'); },
    };
    const keeper = new StageRunner({
      sessions: fake as unknown as RunnerDeps['sessions'], archive, state, settings: { get: () => ({ defaultPresetId: null }) } as unknown as RunnerDeps['settings'],
    });
    sessions.push(
      summary({ id: 'cm1', kind: 'workspace-master', openspec: { change: 'harden-auth', stage: null } }),
      summary({ id: 'cm2', kind: 'workspace-master', openspec: { change: 'gone', stage: null } }),
      summary({ id: 'cm3', kind: 'workspace-master', archivedAt: NOW, openspec: { change: 'add-dark-mode', stage: null } }),
      summary({ id: 'cm4', kind: 'workspace-master', archivedAt: NOW, openspec: { change: 'archived-change', stage: null } }),
      summary({ id: 'work', openspec: { change: 'gone', stage: 'Apply' } }),
    );
    await keeper.reconcileChangeMasters(scope, root, new Set(['harden-auth', 'add-dark-mode']), new Set(['archived-change']));
    expect(sessions.map((session) => [session.id, Boolean(session.archivedAt)])).toEqual([['cm1', false], ['cm2', false], ['cm3', false], ['cm4', false], ['work', false]]);
    expect(calls).toEqual([['cm3', false], ['cm4', false]]);

    const reopened = await keeper.changeMaster(scope, root, schema(), 'add-dark-mode');
    expect(reopened).toMatchObject({ created: false, session: { id: 'cm3' } });
  });

  it('creates an empty Change Master for an archived change that still has sessions, once, and not for other archived changes or scopes', async () => {
    const { root, scope, sessions, created, archived, runner, summary } = setup();
    sessions.push(
      summary({ id: 'old-apply', openspec: { change: 'add-profile-photo', stage: 'Apply' }, scopeId: scope.id }),
      summary({ id: 'foreign', scopeId: 'scope_other', openspec: { change: 'quiet-change', stage: 'Apply' } }),
    );
    await runner.reconcileChangeMasters(scope, root, new Set(['harden-auth', 'add-dark-mode']), new Set(['add-profile-photo', 'quiet-change']));
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      scope,
      title: 'Change Master · add-profile-photo',
      kind: 'workspace-master',
      presetId: 'workspace-master',
      openspec: { change: 'add-profile-photo', stage: null },
      mcp: ['jira'],
    });
    expect(created[0]!.prompt).toBeUndefined();
    expect(sessions.find((session) => session.id === 's1')).toMatchObject({ kind: 'workspace-master', openspec: { change: 'add-profile-photo', stage: null } });
    // Idempotent; quiet-change has no session in this scope, so it gets no Change Master, and the lead is never archived.
    await runner.reconcileChangeMasters(scope, root, new Set(['harden-auth', 'add-dark-mode']), new Set(['add-profile-photo', 'quiet-change']));
    expect(created).toHaveLength(1);
    expect(sessions.filter((session) => session.id !== 'foreign' && session.openspec?.change === 'quiet-change')).toEqual([]);
    expect(archived).toEqual([]);
  });

  it('gets its own instruction, and the Workspace Master gets the delegation one; a backend without tools gets none', () => {
    const { scope, archived } = setup();
    const info = scope.openspec!;
    const text = changeMasterInstruction(info, 'harden-auth');
    for (const archived of [false, true]) {
      const written = changeMasterInstruction(info, 'harden-auth', { tools: true, archived });
      expect(written).not.toContain('${');
      expect(written).toContain('When you need a decision from the user yourself, use ask_user.');
    }
    expect(text).toMatch(/^You are the Change Master of the OpenSpec change "harden-auth" in the planning store "fixture-store"/);
    for (const tool of ['openspec_status', 'openspec_run_stage', 'message_session', 'message_workspace_master', 'link_sessions', 'archive_sessions', 'rename_session', 'task']) expect(text).toContain(tool);
    expect(text).toContain('small, self-contained work in this change\'s own folder goes to a sub-agent with task');
    expect(text).toContain("Small, self-contained work in harden-auth's own folder that is not a stage");
    expect(text).toContain('no new row in the rail');
    expect(text).toContain('Stages always go through this tool, never task or start_session');
    expect(text).toContain('Never start a stage with start_session or task');
    expect(text).toContain('only for work that needs a normal session of its own');
    expect(text).not.toContain('the home of every task');
    expect(text).toContain(`Messages that start with "${APP_MESSAGE_PREFIX}" come from the app`);
    expect(text).toContain('You never edit files');
    expect(text).toContain('never do the work yourself as a fallback');
    expect(text).not.toMatch(/make a small edit/i);
    expect(text).not.toMatch(/do it yourself/i);
    // What changes goes to a session; a stage that cannot start is the user's to start, never the Change Master's work.
    expect(text).toContain('tell the user which stage to start from the OpenSpec panel');
    expect(text).not.toContain('jira_get_issue');
    expect(text).not.toContain('Start every turn');
    expect(text).toContain('Call openspec_status when the turn needs the live state');
    expect(text).toContain('skip it when the question is answered by the conversation');
    expect(changeMasterInstruction(info, 'harden-auth', { tools: true, jira: true })).toContain('jira_get_issue');
    const copilot = changeMasterInstruction(info, 'harden-auth', { tools: false });
    expect(copilot).toContain('does not get howlness\'s session tools');
    expect(copilot).not.toContain('- openspec_run_stage:');
    expect(copilot).not.toContain('message_workspace_master');
    expect(text).toContain('howl-status');
    expect(copilot).toContain('howl-status');

    const lead = workspaceMasterInstruction(info);
    expect(lead).toMatch(/^You are the Workspace Master of the planning store "fixture-store"/);
    for (const tool of ['openspec_status', 'message_change_master', 'openspec_new_change', 'start_session', 'task', 'link_sessions']) expect(lead).toContain(tool);
    expect(lead).toContain('small, self-contained work that belongs to no change');
    expect(lead).toContain('A stage of a change is never a task');
    expect(lead).not.toContain('- openspec_run_stage:');
    const plain = workspaceMasterInstruction(info, { tools: false });
    expect(plain).toContain('does not get howlness\'s session tools');
    expect(plain).not.toContain('- message_change_master:');
    // The Copilot CLI backend reaches the same tools over MCP, so it gets the full instruction plus a note.
    const viaMcp = changeMasterInstruction(info, 'harden-auth', { tools: true, viaMcp: true });
    expect(viaMcp).toContain('- openspec_run_stage:');
    expect(viaMcp).toContain('MCP server "howlness"');
    expect(text).not.toContain('MCP server "howlness"');
    expect(workspaceMasterInstruction(info, { tools: true, viaMcp: true })).toContain('MCP server "howlness"');

    // An archived change's Change Master is read-only: no stage delegation, no stage to point the user at.
    const archivedText = changeMasterInstruction(info, 'harden-auth', { tools: true, archived: true });
    expect(archivedText).toContain('archived OpenSpec change "harden-auth"');
    expect(archivedText).toContain('This change is archived');
    expect(archivedText).not.toContain('start the fitting stage with openspec_run_stage');
    expect(archivedText).not.toContain('point out the "Local env" stage');
    expect(archivedText).not.toContain('make things happen in them');
    const archivedCopilot = changeMasterInstruction(info, 'harden-auth', { tools: false, archived: true });
    expect(archivedCopilot).toContain('archived OpenSpec change "harden-auth"');
    expect(archivedCopilot).not.toContain('tell the user which stage to start');

    // Neither Master runs tests, E2E or checks, whatever the request or a clicked button says: it delegates (ADR-0084).
    for (const instruction of [text, lead, viaMcp]) {
      expect(instruction).toContain('is not "read-only" work and is never yours');
      expect(instruction).toContain('even when the user or a button asks you to run or verify');
      expect(instruction).toContain('delegate it with openspec_run_stage, message_session or start_session');
      expect(instruction).toContain('a send_prompt ("this session") or run_check worded as you running checks');
    }
    expect(text).toContain('openspec_code_quality');
    expect(archivedText).not.toContain('is not "read-only" work');
    for (const text of [archivedText, archivedCopilot]) expect(text).not.toContain('PREPARED CHECKS');
  });

  it('sends every check to its prepared stage, scoped ones included, and offers them as typed steps', () => {
    const { scope } = setup();
    const info = scope.openspec!;
    const master = changeMasterInstruction(info, 'harden-auth');
    expect(master).toContain('every check (review, quality, E2E, SonarQube), read-only ones included');
    expect(master).toMatch(/even a narrow one[^.]*start that stage with openspec_run_stage and put the scope in `notes`/);
    expect(master).toContain('do not load the code-review or pr-review skill');
    expect(master).toContain('a send_prompt step would land back in this session');
    expect(master).toContain('so E2E Validation follows a Code review');
    expect(master).toContain('never start a check on your own initiative');
    expect(changeMasterInstruction(info, 'harden-auth', { tools: false })).toContain('tell them which stage to start from the OpenSpec panel and with what scope');
    expect(changeMasterInstruction(info, 'harden-auth')).toContain("pass that repo's name in `repo`");
    expect(changeMasterInstruction(info, 'harden-auth')).toContain('still shows under you and in harden-auth');
    expect(workspaceMasterInstruction(info)).toContain('goes to its Change Master with message_change_master');
    expect(openspecGuidance(info, { change: 'harden-auth', stage: 'Apply' })).toContain('PREPARED CHECKS');
    expect(openspecStoreNote(info)).toContain('prepared check stages');
  });

  it('hears what a child said when it finished, with the change state', () => {
    const { summary } = setup();
    const items = [
      { kind: 'user', id: 'u1', at: NOW, text: 'Do it', from: 'workspace-master' },
      { kind: 'assistant', id: 'a1', at: NOW, text: 'Found 2 issues.\nN1 and N2.' },
      { kind: 'assistant', id: 'a2', at: NOW, text: '  ' },
    ] as const;
    expect(lastAssistantText([...items])).toBe('Found 2 issues.\nN1 and N2.');
    const child = summary({ id: 'cr1', title: 'Code review: pass 1', openspec: { change: 'harden-auth', stage: 'Code review' } });
    const text = childReport({ child, reason: 'done', last: lastAssistantText([...items]), ...reportContribution(child, 'DIGEST') });
    expect(text).toBe('howlness: The Code review session "Code review: pass 1" (`cr1`) of change harden-auth finished its turn.\n\nIts last message:\n> Found 2 issues.\n> N1 and N2.\n\nDIGEST');
    expect(childReport({ child, reason: 'error', error: 'boom', last: '', ...reportContribution(child, '') })).toMatch(/failed: boom\.\n\nIts last message:\n> \(it wrote no final message\)$/);
    // A Change Master's task is not the Change Master, and the Change Master itself keeps its name in a report.
    const task = summary({ id: 'task1', openspec: { change: 'harden-auth', stage: null } });
    expect(reportContribution(task, '')?.label).toBe('The task session');
    const masterChild = summary({ id: 'cm1', kind: 'workspace-master', openspec: { change: 'harden-auth', stage: null } });
    expect(reportContribution(masterChild, '')?.label).toBe('The Change Master');
  });

  it('reads the ended turn only, even when a queued message already started the next one', () => {
    const at = NOW;
    const ended = [
      { kind: 'user', id: 'u1', at, text: 'Review it', from: 'workspace-master' },
      { kind: 'tool', id: 't1', at, callId: 'c', name: 'read', title: 'read' },
    ] as const;
    const fresh = [
      ...ended,
      { kind: 'assistant', id: 'a1', at, text: 'Review done: 2 findings.' },
      { kind: 'user', id: 'u2', at, text: 'And now something else' },
      { kind: 'assistant', id: 'a2', at, text: 'Next turn text' },
    ] as const;
    const items = turnItems([...fresh], ended.length);
    expect(lastAssistantText(items)).toBe('Review done: 2 findings.');
    expect(turnItems([...fresh], fresh.length)).toHaveLength(fresh.length);
  });
});

describe.concurrent('running checks', () => {
  it('runs the picked checks side by side in one Checks session, each shown as running in the strip', async () => {
    const { root, scope, created, runner, schema } = setup();
    const result = await runner.runChecks(scope, root, schema(), 'harden-auth', { names: ['SonarQube', 'Code Review'] });
    expect(result.refused).toEqual([]);
    expect(created).toHaveLength(1);
    const session = result.started[0]!;
    const report = await runner.checks(scope, root, schema(), 'harden-auth');
    // In the strip's order, whatever order they were picked in.
    expect(session.openspec).toEqual({ change: 'harden-auth', stage: CHECKS_STAGE, checks: report.order.filter((name) => ['Code quality', 'Code review', 'SonarQube'].includes(name)) });
    const running = report.checks.filter((check) => check.running).map((check) => [check.name, check.running!.sessionId, check.enabled]);
    expect(running.map(([name]) => name).sort()).toEqual(['Code quality', 'Code review', 'SonarQube']);
    expect(running.every(([, id, enabled]) => id === session.id && enabled === false)).toBe(true);
    // The others can still start, in a Checks session of their own.
    expect(report.checks.find((check) => check.name === 'Code security')).toMatchObject({ enabled: true, running: null });
    await runner.runChecks(scope, root, schema(), 'harden-auth', { names: ['Code security'] });
    expect(created.at(-1)!.openspec?.checks).toEqual(['Code security']);
  });

  it('puts the previous runs of the same checks away when a new run starts, never a running or another change\'s session', async () => {
    const { root, scope, sessions, archived, runner, summary, schema } = setup();
    const old = [
      summary({ id: 'old-quality', openspec: { change: 'harden-auth', stage: 'Code quality' }, lastTurnEndedAt: '2026-12-08T10:00:00Z' }),
      summary({ id: 'old-review', openspec: { change: 'harden-auth', stage: 'Code review' }, lastTurnEndedAt: '2026-12-08T10:05:00Z' }),
      summary({ id: 'old-checks', openspec: { change: 'harden-auth', stage: CHECKS_STAGE, checks: ['E2E Validation'] }, lastTurnEndedAt: '2026-12-08T10:06:00Z' }),
      summary({ id: 'still-running', openspec: { change: 'harden-auth', stage: 'Code review' }, state: 'running' }),
      summary({ id: 'other-change', openspec: { change: 'add-dark-mode', stage: 'Code review' }, lastTurnEndedAt: '2026-12-08T10:00:00Z' }),
      summary({ id: 'plain', openspec: null, lastTurnEndedAt: '2026-12-08T10:00:00Z' }),
    ];
    sessions.push(...old);
    await runner.runChecks(scope, root, schema(), 'harden-auth', { names: ['Code quality'] });
    expect(archived.map(([id]) => id).sort()).toEqual(['old-checks', 'old-quality']);
    // Reversible, and the transcript stays: the archived sessions keep their record.
    expect(old[0]!.archivedAt).toBe(NOW);
    expect(old[3]!.archivedAt).toBeUndefined();
  });

  it('refuses names that are not checks, and a check that runs already, and starts the rest', async () => {
    const { root, scope, sessions, runner, summary, schema } = setup();
    sessions.push(summary({ id: 'busy', state: 'running', openspec: { change: 'harden-auth', stage: CHECKS_STAGE, checks: ['Code review'] } }));
    const result = await runner.runChecks(scope, root, schema(), 'harden-auth', { names: ['Code quality', 'Code review', 'Apply'] });
    expect(result.started.map((session) => session.openspec?.checks)).toEqual([['Code quality']]);
    expect(result.refused.map((item) => item.name)).toEqual(['Code review', 'Apply']);
    expect(result.refused[1]).toEqual({ name: 'Apply', reason: 'Apply is not a code check' });
    await expect(runner.start(scope, root, schema(), 'harden-auth', 'Code review')).rejects.toThrow(/already running/);
  });

  it('reports the checks in stage order, each with the result of its last run', async () => {
    const { root, stateDir, scope, runner, schema } = setup();
    const report = await runner.checks(scope, root, schema(), 'harden-auth');
    expect(report.order).toEqual(report.checks.map((check) => check.name));
    expect(report.checks.map((check) => check.name)).toEqual(expect.arrayContaining(['E2E Validation', 'Code review', 'Code quality', 'Code security', 'SonarQube']));
    expect(report.checks.every((check) => check.run.kind === 'never' && check.result === null)).toBe(true);
    writeRun(path.join(stateDir, 'reviews', scope.id, 'harden-auth'), {
      sessionId: 'chk', stage: 'Code review', startedAt: NOW, endedAt: NOW, status: 'pass', counts: { high: 0, medium: 0, low: 0 }, code: [], report: 'checks-a.md',
    }, 'chk-code-review');
    const after = await runner.checks(scope, root, schema(), 'harden-auth');
    expect(after.checks.find((check) => check.name === 'Code review')).toMatchObject({ run: { kind: 'fresh' }, result: { status: 'pass', report: 'checks-a.md' } });
    expect((await runner.checks(scope, root, schema(), 'add-dark-mode')).checks).toEqual([]);
  });
});
