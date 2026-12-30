import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Scope, SessionSummary } from '@howlness/protocol';
import { readSchema } from '../../src/features/openspec/schema.js';
import { EXAMPLE_STAGES } from '../../src/features/openspec/custom.js';
import { StageRunner, type RunnerDeps } from '../../src/features/openspec/runner.js';
import { OpenSpecState } from '../../src/features/openspec/state.js';
import { CHECKS_STAGE, type SkillLike } from '../../src/features/openspec/stages.js';
import { CHECKS_REPORT, readRuns, writeRun } from '../../src/features/openspec/codeState.js';
import { removeTempDir, tempDir } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

type CreateInput = Parameters<RunnerDeps['sessions']['create']>[0];

const SKILLS: SkillLike[] = [
  { name: 'openspec-propose', origin: 'project' },
  { name: 'openspec-apply-change', origin: 'project' },
  { name: 'openspec-archive-change', origin: 'project' },
  { name: 'pr-review', origin: 'user' },
  { name: 'ui-check', origin: 'builtin' },
];

/** Folders the tests made. Tests of this file run at the same time, so they are removed when all are done. */
const made: string[] = [];
const keep = (dir: string): string => { made.push(dir); return dir; };
afterAll(() => { for (const dir of made) removeTempDir(dir); });

/** One test's own store, state and runner: nothing here is shared, so the tests can run at the same time. */
function setup() {
  const root = keep(copyFixture('tdd-store'));
  const stateDir = keep(tempDir('openspec-state-'));
  const scope: Scope = {
    id: 'scope_test', kind: 'folder', label: 'store', path: root, addedAt: '2026-12-01T00:00:00Z',
    openspec: { root, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null },
  };
  const sessions: SessionSummary[] = [];
  const created: CreateInput[] = [];
  const archived: string[] = [];
  const state = new OpenSpecState({ dir: () => stateDir });
  const tagged = (id: string, stage: string, state: SessionSummary['state'], change = 'harden-auth'): SessionSummary => ({
    id, scopeId: scope.id, title: id, kind: 'work', state, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    cwd: root, costUsd: 0, tokens: 0, openspec: { change, stage },
  });

  function makeRunner(options: { failCreate?: boolean; settings?: Record<string, unknown> } = {}): StageRunner {
    const fake = {
      summaries: (scopeId?: string) => sessions.filter((session) => !scopeId || session.scopeId === scopeId),
      create: async (input: CreateInput) => {
        if (options.failCreate) throw Object.assign(new Error('No model is available.'), { status: 409 });
        created.push(input);
        const summary = { ...tagged(`s${created.length}`, input.openspec?.stage ?? '', 'running', input.openspec?.change), title: input.title, presetId: input.presetId ?? null };
        sessions.push(summary);
        return { record: {} as never, summary };
      },
    };
    const settings = {
      get: () => ({ openspec: { stageDefaults: { strong: { model: 'test/strong-model', thinking: 'xhigh' } } }, ...options.settings }),
    };
    return new StageRunner({
      sessions: fake as unknown as RunnerDeps['sessions'],
      state,
      settings: settings as unknown as RunnerDeps['settings'],
      skills: () => SKILLS,
      branch: async () => 'feature/harden-auth',
      envFolder: (scopeId, change) => path.join(stateDir, 'env', scopeId, change),
      reviewFolder: (scopeId, change) => path.join(stateDir, 'reviews', scopeId, change),
      archive: (id, isArchived) => {
        archived.push(id);
        const session = sessions.find((item) => item.id === id);
        if (session) session.archivedAt = isArchived ? '2026-12-02T00:00:00Z' : null;
      },
    });
  }

  const runner = makeRunner();
  const schema = () => readSchema(root);
  return { root, stateDir, scope, sessions, created, archived, state, runner, tagged, makeRunner, schema };
}

const status = async (promise: Promise<unknown>) => promise.then(() => 200, (error: { status?: number }) => error.status ?? 500);

describe.concurrent('StageRunner.start', () => {
  it('starts Apply tagged with the change, on the default preset, normal tier, the resolved skill forced', async () => {
    const { root, scope, created, runner, schema } = setup();
    const summary = await runner.start(scope, root, schema(), 'harden-auth', 'Apply');
    expect(summary.openspec).toEqual({ change: 'harden-auth', stage: 'Apply' });
    const input = created[0]!;
    expect(input).toMatchObject({
      kind: 'work', presetId: 'default', model: null, thinking: 'medium',
      skills: ['openspec-apply-change'], openspec: { change: 'harden-auth', stage: 'Apply' }, launchedBy: null,
    });
    expect(input).not.toHaveProperty('title');
    expect(input.prompt).toMatch(/^Work on change harden-auth \("Harden authentication"\)\.\nApply the 4 remaining tasks in tasks\.md of harden-auth/);
    expect(input.prompt).toMatch(/`developer` agent with the task tool/);
    expect(input.prompt).toMatch(/on branch feature\/harden-auth/);
  });

  it('a check is launched by the Change Master so it reports back; Apply is not', async () => {
    const { root, scope, sessions, created, runner, schema, tagged } = setup();
    sessions.push({ ...tagged('master1', '', 'idle'), kind: 'workspace-master', openspec: { change: 'harden-auth', stage: null } });
    await runner.start(scope, root, schema(), 'harden-auth', 'Code review');
    await runner.start(scope, root, schema(), 'harden-auth', 'Apply');
    expect(created[0]!.launchedBy).toBe('master1');
    expect(created[1]!.launchedBy).toBeNull();
  });

  it('a check started by name runs in a Checks session on the checker persona, tagged with the checks it runs', async () => {
    const { root, scope, created, runner, schema } = setup();
    const summary = await runner.start(scope, root, schema(), 'harden-auth', 'Code review');
    expect(summary.openspec).toEqual({ change: 'harden-auth', stage: CHECKS_STAGE });
    expect(created[0]).toMatchObject({
      kind: 'work', presetId: 'checker', title: 'Checks · Code review',
      openspec: { change: 'harden-auth', stage: CHECKS_STAGE, checks: ['Code review'] },
    });
    expect(created[0]!.prompt).toContain('Call run_checks once with checks ["code-review"] and change "harden-auth"');
    expect(created[0]!.prompt).toContain('use check_run_status with that id until the run settles');
    expect(created[0]!.prompt).toMatch(/Do not fix anything/);
  });

  it('a revisited stage gets the follow-up prompt unless the full one is asked for; notes and an edited prompt are kept', async () => {
    const { root, scope, sessions, created, runner, schema } = setup();
    await runner.start(scope, root, schema(), 'harden-auth', 'Propose', { notes: 'Also cover SSO.' });
    expect(created[0]!.prompt).toMatch(/Propose already ran: Propose is already done for this change\. Read what is on disk and continue/);
    expect(created[0]!.prompt).toMatch(/\n\nAlso cover SSO\.$/);
    expect(created[0]).toMatchObject({ model: 'test/strong-model', thinking: 'xhigh', skills: ['openspec-propose'] });
    sessions[0]!.state = 'idle';
    await runner.start(scope, root, schema(), 'harden-auth', 'Propose', { followUp: false });
    expect(created[1]!.prompt).toMatch(/Ask the open questions with ask_user/);
    sessions[1]!.state = 'idle';
    await runner.start(scope, root, schema(), 'harden-auth', 'Propose', { prompt: 'My own prompt.', presetId: 'explorer', model: 'x/y', thinking: 'low', skill: '' });
    expect(created[2]).toMatchObject({ prompt: 'My own prompt.', presetId: 'explorer', model: 'x/y', thinking: 'low', skills: [] });
  });

  it('every stage, Local env and K8s env included, runs on its own choice and tier; the runbook generator is not consulted', async () => {
    const { root, scope, sessions, created, state, makeRunner, schema } = setup();
    state.setCustomStages(EXAMPLE_STAGES.filter((stage) => stage.name === 'K8s env'));
    for (const backend of ['openrouter', 'copilot'] as const) {
      state.setStageSettings(scope.id, { 'K8s env': { contextLimit: 45_000, contextTier: 'default' } }, backend);
    }
    const generator = { model: 'gen/model', thinking: 'low', contextLimit: 64_000, contextTier: 'long_context', presetId: 'explorer' };

    await makeRunner({ settings: { backend: 'openrouter', runbookGenerator: generator } }).start(scope, root, schema(), 'harden-auth', 'K8s env');
    expect(created[0]).toMatchObject({ model: null, thinking: 'medium', contextLimit: 45_000, presetId: 'default' });
    expect(created[0]).not.toHaveProperty('contextTier');
    sessions.length = 0;

    await makeRunner({ settings: { backend: 'copilot', runbookGenerator: generator } }).start(scope, root, schema(), 'harden-auth', 'K8s env');
    expect(created[1]).toMatchObject({ contextTier: 'default', presetId: 'default' });
    expect(created[1]).not.toHaveProperty('contextLimit');
    sessions.length = 0;

    // A stage without a choice of its own starts on its tier: the strong tier's model and effort from the settings.
    await makeRunner({ settings: { backend: 'openrouter', runbookGenerator: generator } }).start(scope, root, schema(), 'harden-auth', 'Propose');
    expect(created[2]).toMatchObject({ presetId: 'default', model: 'test/strong-model', thinking: 'xhigh' });
  });

  it('uses the scope\'s edited template and skill choice', async () => {
    const { root, scope, sessions, created, state, runner, schema } = setup();
    state.setTemplate('Apply', 'Do {change} in {store}, {tasks left} left.');
    state.setSkill('Apply', 'pr-review');
    await runner.start(scope, root, schema(), 'harden-auth', 'Apply');
    expect(created[0]!.prompt).toBe('Work on change harden-auth ("Harden authentication").\nDo harden-auth in fixture-store, 4 left.\nThis folder is on branch feature/harden-auth: work on that branch and do not create another one.');
    expect(created[0]!.skills).toEqual(['pr-review']);
    state.setSkill('Apply', '');
    await runner.start(scope, root, schema(), 'harden-auth', 'Code quality');
    sessions.forEach((session) => { session.state = 'idle'; });
    await runner.start(scope, root, schema(), 'harden-auth', 'Apply');
    expect(created[2]!.skills).toEqual([]);
  });

  it('archives the older finished run of a stage only when a newer run of that stage starts', async () => {
    const { root, scope, sessions, archived, runner, schema } = setup();
    // Finishing archives nothing: the run stays in the rail until something replaces it.
    await runner.start(scope, root, schema(), 'harden-auth', 'Apply');
    sessions.forEach((session) => { session.state = 'idle'; });
    expect(archived).toEqual([]);
    // A newer Apply starts: the older finished one goes, the newest stays visible.
    await runner.start(scope, root, schema(), 'harden-auth', 'Apply');
    expect(archived).toEqual(['s1']);
    expect(sessions.filter((session) => !session.archivedAt).map((session) => session.id)).toEqual(['s2']);
    // Nothing newer after it: the newest run of the stage is kept, however long it has been finished.
    sessions.forEach((session) => { session.state = 'idle'; });
    expect(sessions.filter((session) => !session.archivedAt).map((session) => session.id)).toEqual(['s2']);
    // A run of another stage of the same change is not touched by a start of this one.
    await runner.start(scope, root, schema(), 'harden-auth', 'Code review');
    expect(archived).toEqual(['s1']);
  });

  it('refuses a clash or a closed gate with 409 and the reason', async () => {
    const { root, scope, sessions, runner, tagged, makeRunner, schema } = setup();
    sessions.push(tagged('busy', 'Apply', 'running'));
    await expect(runner.start(scope, root, schema(), 'harden-auth', 'Apply')).rejects.toMatchObject({ status: 409, message: /Apply is already running/ });
    await expect(runner.start(scope, root, schema(), 'harden-auth', 'Archive')).rejects.toMatchObject({ status: 409, message: /other sessions of this change finish/ });
    // A session waiting for an answer still counts as working.
    sessions[0]!.state = 'needs';
    expect(await status(runner.start(scope, root, schema(), 'harden-auth', 'Apply'))).toBe(409);
    // Another stage runs side by side.
    expect(await status(runner.start(scope, root, schema(), 'harden-auth', 'Code review'))).toBe(200);
    // add-dark-mode has a design and no tasks yet.
    await expect(runner.start(scope, root, schema(), 'add-dark-mode', 'Apply')).rejects.toMatchObject({ status: 409, message: /needs tasks\.md: run Review/ });
    expect(await status(runner.start(scope, root, schema(), 'add-dark-mode', 'Review'))).toBe(200);
    expect(await status(runner.start(scope, root, schema(), '2026-11-30-add-profile-photo', 'Propose'))).toBe(409);
    // Asked before the stage starts, not found out at its last step.
    await expect(runner.start(scope, root, schema(), 'harden-auth', 'Open PR')).rejects.toMatchObject({ status: 409, code: 'pull-requests-off' });
    const allowed = makeRunner({ settings: { backend: 'openrouter', cliTools: { gh: { mode: 'read-write' } } } });
    expect(await status(allowed.start(scope, root, schema(), 'harden-auth', 'Open PR'))).toBe(200);
    expect(await status(runner.start(scope, root, schema(), 'harden-auth', 'Nope'))).toBe(404);
    expect(await status(runner.start(scope, root, schema(), 'missing', 'Propose'))).toBe(404);
  });

  it('enforces the review gate until the user chooses "Apply anyway"', async () => {
    const { root, scope, state, runner, schema } = setup();
    const review = path.join(root, 'openspec/changes/harden-auth/review.md');
    fs.writeFileSync(review, '# Review\n\nVERDICT: REVISE\nCHANGES_APPLIED: n/a\n');
    const tasks = path.join(root, 'openspec/changes/harden-auth/tasks.md');
    fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace(/\[x\]/gi, '[ ]'));
    await expect(runner.start(scope, root, schema(), 'harden-auth', 'Apply')).rejects.toMatchObject({ status: 409, message: /REVISE/ });
    const detail = await runner.detail(scope, root, schema(), 'harden-auth');
    expect(detail.reviewGate).toMatch(/REVISE/);
    expect(detail.actions.find((action) => action.name === 'Apply')).toMatchObject({ enabled: false });
    state.setReviewOverride(scope.id, 'harden-auth', true);
    expect(await status(runner.start(scope, root, schema(), 'harden-auth', 'Apply'))).toBe(200);
    expect((await runner.detail(scope, root, schema(), 'harden-auth')).reviewOverride).toBe(true);
  });
});

describe.concurrent('StageRunner.preview and detail', () => {
  it('previews the prompt, skill, preset and tier without starting anything', async () => {
    const { root, scope, created, runner, schema } = setup();
    const preview = await runner.preview(scope, root, schema(), 'add-dark-mode', 'Review');
    expect(preview).toMatchObject({ change: 'add-dark-mode', stage: 'Review', followUp: null, presetId: 'default', tier: 'strong', model: 'test/strong-model', enabled: true, waitText: null });
    expect(preview.prompt).toBe(preview.fullPrompt);
    expect(preview.skillOptions).toEqual(['openspec-apply-change', 'openspec-archive-change', 'openspec-propose']);
    expect(created).toEqual([]);
    const blocked = await runner.preview(scope, root, schema(), 'add-dark-mode', 'Apply');
    expect(blocked.enabled).toBe(false);
    expect(blocked.waitText).toMatch(/needs tasks\.md/);
    const scoped = await runner.preview(scope, root, schema(), 'add-dark-mode', 'Review', { notes: ' Only the uncommitted changes. ' });
    expect(scoped.prompt).toBe(`${preview.prompt}\n\nOnly the uncommitted changes.`);
    expect(scoped.fullPrompt).toBe(`${preview.fullPrompt}\n\nOnly the uncommitted changes.`);
  });

  it('lists the change\'s tagged sessions in the detail, with the Next action', async () => {
    const { root, scope, sessions, runner, tagged, schema } = setup();
    sessions.push(tagged('other', 'Apply', 'idle', 'add-dark-mode'), tagged('mine', 'Apply', 'running'));
    const detail = await runner.detail(scope, root, schema(), 'harden-auth');
    expect(detail.sessions.map((session) => session.id)).toEqual(['mine']);
    expect(detail.next).toMatchObject({ name: 'Apply', enabled: false, waitText: 'Apply is already running' });
    expect(detail.activity).toEqual([{ step: 'Apply', state: 'running', sessionId: 'mine', stage: 'Apply' }]);
  });

  it('Next goes through the code checks, then Sync, then Archive once the change is done', async () => {
    const { root, stateDir, scope, sessions, state, runner, tagged, schema } = setup();
    // SonarQube ships on by default and is a check of its own; this test follows the built-in checks.
    state.setShipped('SonarQube', false);
    const dir = path.join(root, 'openspec/changes/harden-auth');
    const tasks = path.join(dir, 'tasks.md');
    fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace(/\[ \]/g, '[x]'));
    fs.writeFileSync(path.join(dir, 'verify.md'), '# Verify\n\nAll good.\n');
    const next = async () => (await runner.detail(scope, root, schema(), 'harden-auth')).next;
    // Every check that never ran is offered together: one click runs them all in one Checks session.
    expect(await next()).toMatchObject({ name: 'E2E Validation', text: 'Run code checks', enabled: true, checks: ['E2E Validation', 'Code review', 'Code security', 'Code quality'] });
    const three = ['Code review', 'Code security', 'Code quality'];
    sessions.push({ ...tagged('c', CHECKS_STAGE, 'running'), openspec: { change: 'harden-auth', stage: CHECKS_STAGE, checks: three } });
    // While a Checks session runs three of them, Next leads with a running one and can still start the fourth.
    expect(await next()).toMatchObject({ name: 'Code review', enabled: true });
    // It ends, and the run records it left make those three fresh: E2E Validation is the one left.
    sessions[0]!.state = 'idle';
    const folder = path.join(stateDir, 'reviews', scope.id, 'harden-auth');
    const ended = new Date(Date.now() + 60_000).toISOString();
    for (const name of three) {
      writeRun(folder, { sessionId: 'c', stage: name, startedAt: ended, endedAt: ended, status: 'pass', counts: { high: 0, medium: 0, low: 0 }, code: [], report: 'checks-x.md' }, `c-${name}`);
    }
    expect(await next()).toMatchObject({ name: 'E2E Validation', text: 'Run E2E Validation', enabled: true });
    sessions.push(tagged('e', 'E2E Validation', 'idle'));
    expect(await next()).toMatchObject({ name: 'Sync', text: 'Sync the specs', enabled: true });
    expect((await next())?.checks).toBeUndefined();
    sessions.push(tagged('y', 'Sync', 'idle'));
    expect(await next()).toMatchObject({ name: 'Archive', enabled: true });
  });
});

describe.concurrent('StageRunner.newChange', () => {
  it('creates the change folder and starts Propose with the description', async () => {
    const { root, scope, created, runner, schema } = setup();
    const result = await runner.newChange(scope, root, schema(), { description: 'Add an audit log for admin actions' });
    expect(result.change).toBe('add-an-audit-log-for-admin-actions');
    const folder = path.join(root, 'openspec/changes', result.change);
    expect(fs.readFileSync(path.join(folder, '.openspec.yaml'), 'utf8')).toMatch(/^schema: tdd-workflow\ncreated: \d{4}-\d{2}-\d{2}\n$/);
    expect(created[0]).toMatchObject({ openspec: { change: result.change, stage: 'Propose' } });
    expect(created[0]).not.toHaveProperty('title');
    expect(created[0]!.prompt).toMatch(/^Work on change add-an-audit-log-for-admin-actions\.\n/);
    expect(created[0]!.prompt).toMatch(/What the change is about, in my words:\nAdd an audit log for admin actions$/);
    // The same description again gets the next free id.
    const again = await runner.newChange(scope, root, schema(), { description: 'Add an audit log for admin actions' });
    expect(again.change).toBe('add-an-audit-log-for-admin-actions-2');
  });

  it('refuses an empty description or a taken id, and leaves no folder when no session can start', async () => {
    const { root, scope, runner, makeRunner, schema } = setup();
    expect(await status(runner.newChange(scope, root, schema(), { description: '  ' }))).toBe(400);
    expect(await status(runner.newChange(scope, root, schema(), { description: 'x', id: 'harden-auth' }))).toBe(409);
    expect(await status(runner.newChange(scope, root, schema(), { description: 'x', id: 'add-profile-photo' }))).toBe(409);
    expect(await status(runner.newChange(scope, root, schema(), { description: 'x', id: '../evil' }))).toBe(400);
    const failing = makeRunner({ failCreate: true });
    expect(await status(failing.newChange(scope, root, schema(), { description: 'x', id: 'never-started' }))).toBe(409);
    expect(fs.existsSync(path.join(root, 'openspec/changes/never-started'))).toBe(false);
  });
});

describe.concurrent('StageRunner: the picked checks run in one Checks session (ADR-0090)', () => {
  it('starts one session for the picked checks, in stage order, expanding the legacy merged name and refusing unknown ones', async () => {
    const { root, scope, created, runner, schema } = setup();
    const result = await runner.runChecks(scope, root, schema(), 'harden-auth', { names: ['Code security', 'Code Review', 'Nope'], notes: 'Look at auth.' });
    expect(result.started).toHaveLength(1);
    expect(result.refused).toEqual([{ name: 'Nope', reason: 'Nope is not a code check' }]);
    expect(created).toHaveLength(1);
    expect(created[0]!.openspec).toEqual({ change: 'harden-auth', stage: CHECKS_STAGE, checks: ['Code review', 'Code security', 'Code quality'] });
    expect(created[0]!.prompt).toContain('checks ["code-review", "code-security", "code-quality"]');
    expect(created[0]!.prompt).toMatch(/\n\nNotes:\nLook at auth\.$/);
  });

  it('refuses a check that is running already, and starts the rest', async () => {
    const { root, scope, sessions, created, runner, schema, tagged } = setup();
    sessions.push({ ...tagged('c', CHECKS_STAGE, 'running'), openspec: { change: 'harden-auth', stage: CHECKS_STAGE, checks: ['Code review'] } });
    const result = await runner.runChecks(scope, root, schema(), 'harden-auth', { names: ['Code review', 'Code security'] });
    expect(result.refused).toEqual([{ name: 'Code review', reason: expect.stringMatching(/^Code review is already running/) }]);
    expect(created[0]!.openspec?.checks).toEqual(['Code security']);
    expect(await status(runner.runChecks(scope, root, schema(), 'harden-auth', { names: [] }))).toBe(400);
    expect(await status(runner.start(scope, root, schema(), 'harden-auth', 'Code review'))).toBe(409);
  });

  it('replaces the finished Checks sessions of the change and older runs of the same checks', async () => {
    const { root, scope, sessions, archived, runner, tagged, schema } = setup();
    sessions.push(
      { ...tagged('old-checks', CHECKS_STAGE, 'idle'), openspec: { change: 'harden-auth', stage: CHECKS_STAGE, checks: ['E2E Validation'] } },
      tagged('old-review', 'Code review', 'idle'),
      tagged('applied', 'Apply', 'idle'),
    );
    await runner.runChecks(scope, root, schema(), 'harden-auth', { names: ['Code review'] });
    expect(archived.sort()).toEqual(['old-checks', 'old-review']);
  });

  it('prepares each check on the checker persona and saves one report plus a run record per check', async () => {
    const { root, stateDir, scope, runner, schema } = setup();
    const saved: string[] = [];
    const plan = await runner.prepareChecks(scope, root, schema(), 'harden-auth', { checks: ['code-security', 'code-review', 'bogus'], notes: 'Mind the tokens.' }, 'sess1', (change) => saved.push(change));
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.unknown).toEqual(['bogus']);
    expect(plan.checks.map((check) => [check.id, check.preset])).toEqual([['code-review', 'checker'], ['code-security', 'checker']]);
    expect(plan.checks[1]!.prompt).toContain('You run one check of a parallel checks run: Code security.');
    expect(plan.checks[1]!.prompt).toContain('Mind the tokens.');
    expect(plan.checks[1]!.prompt).toMatch(/This is a read-only check: change nothing/);
    expect(plan.checks[1]!).toMatchObject({ model: 'test/strong-model', effort: 'xhigh' });
    const sections = plan.checks.map((check, index) => ({
      id: check.id, name: check.name, icon: check.icon, status: index ? 'findings' as const : 'pass' as const,
      counts: index ? { high: 1, medium: 0, low: 2 } : { high: 0, medium: 0, low: 0 }, body: 'x',
    }));
    const written = await plan.save('# Checks\n', sections as never);
    const folder = path.join(stateDir, 'reviews', scope.id, 'harden-auth');
    expect(written?.name).toMatch(CHECKS_REPORT);
    expect(fs.readFileSync(path.join(folder, written!.name), 'utf8')).toBe('# Checks\n');
    expect(saved).toEqual(['harden-auth']);
    const runs = readRuns(folder).sort((a, b) => a.stage.localeCompare(b.stage));
    expect(runs.map((run) => [run.stage, run.status, run.report])).toEqual([
      ['Code review', 'pass', written!.name],
      ['Code security', 'findings', written!.name],
    ]);
    expect(runs[1]!.counts).toEqual({ high: 1, medium: 0, low: 2 });
  });
});

describe.concurrent('StageRunner.start: a check replaces the finished runs of the same check', () => {
  it('archives the older finished Code review sessions of the change once the new one exists', async () => {
    const { root, scope, sessions, created, archived, runner, tagged, schema } = setup();
    sessions.push(
      tagged('old-idle', 'Code review', 'idle'),
      tagged('old-error', 'Code review', 'error'),
      tagged('quality', 'Code quality', 'idle'),
      tagged('other-change', 'Code review', 'idle', 'another-change'),
    );
    await runner.start(scope, root, schema(), 'harden-auth', 'Code review');
    expect(archived.sort()).toEqual(['old-error', 'old-idle']);
    expect(created[0]!.openspec?.stage).toBe(CHECKS_STAGE);
  });

  it('leaves the older sessions alone when the new one cannot start, and only the same stage replaces them', async () => {
    const { root, scope, sessions, archived, runner, tagged, makeRunner, schema } = setup();
    sessions.push(tagged('old-idle', 'Code review', 'idle'), tagged('applied', 'Apply', 'idle'));
    const failing = makeRunner({ failCreate: true });
    await failing.start(scope, root, schema(), 'harden-auth', 'Code review').catch(() => undefined);
    expect(archived).toEqual([]);
    // A start of Apply replaces the finished Apply of this change, and leaves the Code review alone.
    await runner.start(scope, root, schema(), 'harden-auth', 'Apply');
    expect(archived).toEqual(['applied']);
    expect(sessions.find((session) => session.id === 'old-idle')?.archivedAt).toBeUndefined();
  });
});

describe.concurrent('StageRunner: review folder, local env and per-stage MCP (Phase 5.2/5.3/5.5)', () => {
  it('E2E Validation runs as a check with the ui-check skill and the strong tier, and writes no document of its own', async () => {
    const { root, scope, runner, schema } = setup();
    const plan = await runner.prepareChecks(scope, root, schema(), 'harden-auth', { checks: ['e2e-validation'] }, 'sess1');
    if ('error' in plan) throw new Error(plan.error);
    const check = plan.checks[0]!;
    expect(check).toMatchObject({ name: 'E2E Validation', preset: 'checker', model: 'test/strong-model', effort: 'xhigh', skills: ['ui-check'] });
    expect(check.prompt).toMatch(/Work on change harden-auth/);
    expect(check.prompt).toMatch(/ui_open[\s\S]*ui_logs/);
    expect(check.prompt).not.toContain('e2e.md');
    expect(check.mcp).toBeUndefined();
  });

  it('the Local env stage gets the env folder and the change\'s code repos; K8s env asks for the Kubernetes MCP', async () => {
    const { root, stateDir, scope, created, state, runner, schema } = setup();
    const examples = (await import('../../src/features/openspec/custom.js')).EXAMPLE_STAGES;
    state.setCustomStages(examples.filter((stage) => stage.name === 'Local env' || stage.name === 'K8s env'));
    await runner.start(scope, root, schema(), 'harden-auth', 'Local env');
    const env = path.join(stateDir, 'env', scope.id, 'harden-auth');
    expect(created[0]!.prompt).toContain(`${env}/runbooks/<repo>.local.md`);
    expect(created[0]!.prompt).toMatch(/The code is in .+: run the services from there/);
    expect(created[0]!.mcp).toBeUndefined();
    await runner.start(scope, root, schema(), 'harden-auth', 'K8s env');
    expect(created[1]!.mcp).toEqual(['kubernetes']);
    expect(created[1]!.prompt).toContain(`${env}/env.json`);
  });
});
