import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Scope, SessionSummary } from '@howlness/protocol';
import { readSchema } from '../../src/features/openspec/schema.js';
import { EXAMPLE_STAGES } from '../../src/features/openspec/custom.js';
import { StageRunner, type RunnerDeps } from '../../src/features/openspec/runner.js';
import { OpenSpecState } from '../../src/features/openspec/state.js';
import { MERGED_CHECK, type SkillLike } from '../../src/features/openspec/stages.js';
import { tempDir } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

type CreateInput = Parameters<RunnerDeps['sessions']['create']>[0];

const SKILLS: SkillLike[] = [
  { name: 'openspec-propose', origin: 'project' },
  { name: 'openspec-apply-change', origin: 'project' },
  { name: 'openspec-archive-change', origin: 'project' },
  { name: 'pr-review', origin: 'user' },
  { name: 'ui-check', origin: 'builtin' },
];

let root = '';
let stateDir = '';
let scope: Scope;
let sessions: SessionSummary[];
let created: CreateInput[];
let archived: string[];
let state: OpenSpecState;
let runner: StageRunner;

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
    // The merged check's operations belong to this test's folder too: the default lives under the shared test data dir.
    checksFolder: (scopeId, change) => path.join(stateDir, 'checks', scopeId, `${change}.json`),
    archive: (id, isArchived) => {
      archived.push(id);
      const session = sessions.find((item) => item.id === id);
      if (session) session.archivedAt = isArchived ? '2026-12-02T00:00:00Z' : null;
    },
  });
}

beforeEach(() => {
  root = copyFixture('tdd-store');
  stateDir = tempDir('openspec-state-');
  scope = {
    id: 'scope_test', kind: 'folder', label: 'store', path: root, addedAt: '2026-12-01T00:00:00Z',
    openspec: { root, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null },
  };
  sessions = [];
  created = [];
  archived = [];
  state = new OpenSpecState({ dir: () => stateDir });
  runner = makeRunner();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(stateDir, { recursive: true, force: true });
});

const schema = () => readSchema(root);
const status = async (promise: Promise<unknown>) => promise.then(() => 200, (error: { status?: number }) => error.status ?? 500);

describe('StageRunner.start', () => {
  it('starts Apply tagged with the change, on the default preset, normal tier, the resolved skill forced', async () => {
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
    sessions.push({ ...tagged('master1', '', 'idle'), kind: 'workspace-master', openspec: { change: 'harden-auth', stage: null } });
    await runner.start(scope, root, schema(), 'harden-auth', 'Code review');
    await runner.start(scope, root, schema(), 'harden-auth', 'Apply');
    expect(created[0]!.launchedBy).toBe('master1');
    expect(created[1]!.launchedBy).toBeNull();
  });

  it('Code review starts on the code-reviewer preset with the strong tier from settings', async () => {
    await runner.start(scope, root, schema(), 'harden-auth', 'Code review');
    expect(created[0]).toMatchObject({ presetId: 'code-reviewer', model: 'test/strong-model', thinking: 'xhigh', skills: [] });
  });

  it('a revisited stage gets the follow-up prompt unless the full one is asked for; notes and an edited prompt are kept', async () => {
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
    await makeRunner({ settings: { backend: 'openrouter', runbookGenerator: generator } }).start(scope, root, schema(), 'harden-auth', 'Code review');
    expect(created[2]).toMatchObject({ presetId: 'code-reviewer', model: 'test/strong-model', thinking: 'xhigh' });
  });

  it('uses the scope\'s edited template and skill choice', async () => {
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

describe('StageRunner.preview and detail', () => {
  it('previews the prompt, skill, preset and tier without starting anything', async () => {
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
    sessions.push(tagged('other', 'Apply', 'idle', 'add-dark-mode'), tagged('mine', 'Apply', 'running'));
    const detail = await runner.detail(scope, root, schema(), 'harden-auth');
    expect(detail.sessions.map((session) => session.id)).toEqual(['mine']);
    expect(detail.next).toMatchObject({ name: 'Apply', enabled: false, waitText: 'Apply is already running' });
    expect(detail.activity).toEqual([{ step: 'Apply', state: 'running', sessionId: 'mine', stage: 'Apply' }]);
  });

  it('Next goes through the code checks, then Sync, then Archive once the change is done', async () => {
    // SonarQube ships on by default and is a check of its own; this test follows the E2E Validation / merged code check pair.
    state.setShipped('SonarQube', false);
    const dir = path.join(root, 'openspec/changes/harden-auth');
    const tasks = path.join(dir, 'tasks.md');
    fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace(/\[ \]/g, '[x]'));
    fs.writeFileSync(path.join(dir, 'verify.md'), '# Verify\n\nAll good.\n');
    const next = async () => (await runner.detail(scope, root, schema(), 'harden-auth')).next;
    // E2E Validation comes first; the two code checks are one operation behind it, offered by their own name.
    expect(await next()).toMatchObject({ name: 'E2E Validation', text: 'Run code checks', enabled: true, checks: ['E2E Validation', 'Code Review'] });
    sessions.push(tagged('r', 'Code review', 'idle'), tagged('q', 'Code quality', 'running'));
    // While a half runs the pair cannot start again: Next still offers it, disabled.
    expect(await next()).toMatchObject({ name: 'Code Review', enabled: false });
    sessions[1]!.state = 'idle';
    // The pair is fresh now, but E2E Validation has still not run: Next keeps to it.
    expect(await next()).toMatchObject({ name: 'E2E Validation', text: 'Run E2E Validation', enabled: true });
    sessions.push(tagged('e', 'E2E Validation', 'idle'));
    expect(await next()).toMatchObject({ name: 'Sync', text: 'Sync the specs', enabled: true });
    expect((await next())?.checks).toBeUndefined();
    sessions.push(tagged('y', 'Sync', 'idle'));
    expect(await next()).toMatchObject({ name: 'Archive', enabled: true });
  });
});

describe('StageRunner.newChange', () => {
  it('creates the change folder and starts Propose with the description', async () => {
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
    expect(await status(runner.newChange(scope, root, schema(), { description: '  ' }))).toBe(400);
    expect(await status(runner.newChange(scope, root, schema(), { description: 'x', id: 'harden-auth' }))).toBe(409);
    expect(await status(runner.newChange(scope, root, schema(), { description: 'x', id: 'add-profile-photo' }))).toBe(409);
    expect(await status(runner.newChange(scope, root, schema(), { description: 'x', id: '../evil' }))).toBe(400);
    const failing = makeRunner({ failCreate: true });
    expect(await status(failing.newChange(scope, root, schema(), { description: 'x', id: 'never-started' }))).toBe(409);
    expect(fs.existsSync(path.join(root, 'openspec/changes/never-started'))).toBe(false);
  });
});

describe('StageRunner: the merged check runs Code quality, then Code review', () => {
  it('tags each half with its own stage, so the review session reads Code review', async () => {
    const result = await runner.runChecks(scope, root, schema(), 'harden-auth', { names: [MERGED_CHECK] });
    expect(result.started.map((session) => session.openspec?.stage)).toEqual(['Code quality']);
    expect(result.queued).toEqual(['Code review']);
    // The fixer half finished: the review half starts in a session of its own, tagged Code review.
    sessions[0]!.state = 'idle';
    const next = await runner.checkFinished(result.started[0]!.id, true);
    expect(next?.started?.openspec).toEqual({ change: 'harden-auth', stage: 'Code review' });
    expect(created.map((input) => input.openspec?.stage)).toEqual(['Code quality', 'Code review']);
    expect(promptsMatchStages()).toBe(true);
    expect(runner.operationsOf(scope.id, 'harden-auth').at(-1)).toMatchObject({ stages: ['Code quality', 'Code review'], done: ['Code quality'] });

    function promptsMatchStages(): boolean {
      return created.filter((input) => input.openspec?.stage === 'Code quality').every((input) => input.prompt.includes('Check and fix the code quality'))
        && created.filter((input) => input.openspec?.stage === 'Code review').every((input) => input.prompt.includes('Review the code written for'));
    }
  });

  it('marks no half done and starts no review when the fixer fails or is stopped', async () => {
    const result = await runner.runChecks(scope, root, schema(), 'harden-auth', { names: [MERGED_CHECK] });
    sessions[0]!.state = 'interrupted';
    const next = await runner.checkFinished(result.started[0]!.id, false);
    expect(next).toMatchObject({ started: null, dropped: ['Code review'] });
    expect(created.map((input) => input.openspec?.stage)).toEqual(['Code quality']);
    const operation = runner.operationsOf(scope.id, 'harden-auth').at(-1)!;
    expect(operation.done).toEqual([]);
    expect(operation.endedAt).not.toBeNull();
  });
});

describe('StageRunner.start: a check replaces the finished runs of the same check', () => {
  it('archives the older finished Code review sessions of the change once the new one exists', async () => {
    sessions.push(
      tagged('old-idle', 'Code review', 'idle'),
      tagged('old-error', 'Code review', 'error'),
      tagged('quality', 'Code quality', 'idle'),
      tagged('other-change', 'Code review', 'idle', 'another-change'),
    );
    await runner.start(scope, root, schema(), 'harden-auth', 'Code review');
    expect(archived.sort()).toEqual(['old-error', 'old-idle']);
  });

  it('leaves the older sessions alone when the new one cannot start, and only the same stage replaces them', async () => {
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

describe('StageRunner: review folder, local env and per-stage MCP (Phase 5.2/5.3/5.5)', () => {
  it('E2E Validation starts on the code-reviewer preset with the ui-check skill and writes e2e.md into the review folder', async () => {
    await runner.start(scope, root, schema(), 'harden-auth', 'E2E Validation');
    const input = created[0]!;
    const folder = path.join(stateDir, 'reviews', scope.id, 'harden-auth');
    expect(input).toMatchObject({ presetId: 'code-reviewer', model: 'test/strong-model', thinking: 'xhigh', skills: ['ui-check'], openspec: { change: 'harden-auth', stage: 'E2E Validation' } });
    expect(input.prompt).toContain(`${folder}/e2e.md`);
    expect(input.prompt).toMatch(/^Work on change harden-auth/);
    expect(input.prompt).toMatch(/ui_open[\s\S]*ui_logs/);
    expect(fs.statSync(folder).isDirectory()).toBe(true);
  });

  it('Code review writes one file per repo into the review folder', async () => {
    await runner.start(scope, root, schema(), 'harden-auth', 'Code review');
    const input = created[0]!;
    const folder = path.join(stateDir, 'reviews', scope.id, 'harden-auth');
    expect(input.prompt).toContain(`Markdown file in ${folder}`);
    expect(fs.statSync(folder).isDirectory()).toBe(true);
    expect(input.mcp).toBeUndefined();
  });

  it('the Local env stage gets the env folder and the change\'s code repos; K8s env asks for the Kubernetes MCP', async () => {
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
