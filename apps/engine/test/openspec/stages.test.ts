import { describe, expect, it } from 'vitest';
import type { CheckState, SessionSummary } from '@howlness/protocol';
import {
  CHECKS_STAGE,
  actionClashes,
  clashText,
  actionEnabled,
  actionRevisitable,
  actionWaitText,
  barStep,
  changeStep,
  composeFollowUpPrompt,
  composeStagePrompt,
  coordinationGate,
  DEFAULT_TARGET_REPOS,
  latestStageSessions,
  nextAction,
  nextStageIndex,
  nextStepText,
  noChange,
  normalizeStageDefaults,
  resolveStageSkill,
  sanitizeStageSettings,
  stageChoice,
  reviewGate,
  stageByName,
  stageDefaults,
  stageFollowUp,
  stageRuns,
  STAGES,
  stageVariables,
  stageView,
  STEP_NAMES,
  stepActivity,
  stepOfStage,
  STEPS,
  stepState,
  stepSubLabel,
  tasksPhaseActive,
  visibleStages,
  type SkillLike,
  type StageChange,
} from '../../src/features/openspec/stages.js';

// Ported from the legacy stage tests. Dropped with the
// features they tested: SonarQube, Local env, Figma, PBI variables and credits.

const skill = (name: string, origin: SkillLike['origin'] = 'user', extra: Partial<SkillLike> = {}): SkillLike => ({ name, origin, ...extra });
const skills = [
  skill('openspec-explore', 'project'), skill('openspec-propose', 'project'), skill('openspec-apply-change', 'project'), skill('openspec-verify-change', 'project'),
  skill('openspec-archive-change', 'project'), skill('pr-review'), skill('figma-design-system'), skill('openspec-apply-old', 'user', { disabled: true }),
];
const APPROVED = { verdict: 'APPROVE' as const, changesApplied: 'n/a' as const, passed: true };
const DEFAULT_SCHEMA = ['proposal', 'specs', 'design', 'tasks'];
const at = (step: number, extra: Partial<StageChange> = {}): StageChange => ({ step, ...extra });

describe('stage definitions', () => {
  it('Apply starts on the default preset and its prompt delegates the coding to the developer preset', () => {
    const apply = stageByName('Apply')!;
    expect(apply.preset).toBeUndefined();
    expect(apply.task).toMatch(/`developer` agent with the task tool/);
  });

  it('Code review starts on the code-reviewer preset; Code quality on the default one', () => {
    expect(stageByName('Code review')!.preset).toBe('code-reviewer');
    expect(stageByName('Code quality')!.preset).toBeUndefined();
  });

  it('E2E Validation is a built-in check before Code review, on the code-reviewer preset with the ui-check skill', () => {
    const e2e = stageByName('E2E Validation')!;
    expect(e2e).toMatchObject({ step: 'Apply', kind: 'run', check: true, branch: true, tier: 'strong', preset: 'code-reviewer', bundled: 'ui-check', icon: '🧪' });
    expect(e2e.hidden).toBeUndefined();
    expect(e2e.words).toEqual(['e2e-validation', 'e2e']);
    expect(STAGES.findIndex((stage) => stage.name === 'E2E Validation')).toBeLessThan(STAGES.findIndex((stage) => stage.name === 'Code review'));
    // The folder's own skill with the stage word runs instead; else the ui-check skill howlness ships.
    expect(resolveStageSkill(e2e, [skill('ui-check', 'builtin')])).toMatchObject({ skill: { name: 'ui-check' }, matchedBy: 'ships with howlness' });
    expect(resolveStageSkill(e2e, [skill('ui-check', 'builtin'), skill('team-e2e-validation', 'project')]).skill?.name).toBe('team-e2e-validation');
    expect(resolveStageSkill(e2e, [skill('ui-check', 'builtin', { disabled: true })]).skill).toBeNull();
  });

  it('the bar has three steps: Propose has Review, Apply has Update change and the code checks, Archive has Sync', () => {
    expect(STEP_NAMES).toEqual(['Propose', 'Apply', 'Archive']);
    expect(STEPS.flatMap((s) => [...s.actions, ...s.extras]).sort()).toEqual(STAGES.map((s) => s.name).sort());
    expect(STEPS[0]!.actions).toEqual(['Propose', 'Review']);
    expect(STEPS[0]!.extras).toEqual(['Open PR']);
    expect(STEPS[1]!.actions).toEqual(['Apply', 'Update change', 'E2E Validation', 'Code review', 'Code security', 'Code quality']);
    expect(STEPS[2]!.actions).toEqual(['Sync', 'Archive']);
    expect([-1, 0, 1, 2, 3, 4, 5].map((step) => barStep({ step }))).toEqual([-1, 0, 0, 0, 1, 1, 2]);
    expect(stepState({ step: 1 }, 0)).toBe('current');
    expect(stepState({ step: 3 }, 0)).toBe('done');
    expect(stepState({ step: 4 }, 1)).toBe('current');
    expect(stepState({ step: -1 }, 0)).toBe('todo');
    expect(stepState({ step: 5, allDone: true }, 2)).toBe('done');
  });

  it('Open PR is offered and runs on the bundled pr-description skill; no legacy-only stage survives', () => {
    expect(stageByName('Open PR')?.hidden).toBeUndefined();
    expect(visibleStages().map((s) => s.name)).toContain('Open PR');
    // The folder's own PR skill wins; else the one howlness ships (a builtin is not a stage candidate by name).
    const bundled = [skill('pr-description', 'builtin'), skill('openspec-propose', 'project')];
    expect(resolveStageSkill(stageByName('Open PR')!, bundled)).toMatchObject({ skill: { name: 'pr-description' }, matchedBy: 'ships with howlness' });
    expect(resolveStageSkill(stageByName('Open PR')!, [...bundled, skill('team-pr-description-writer', 'project')]).skill?.name).toBe('team-pr-description-writer');
    expect(resolveStageSkill(stageByName('Open PR')!, [skill('pr-description', 'builtin', { disabled: true })]).skill).toBeNull();
    for (const gone of ['SonarQube', 'Local env']) expect(stageByName(gone)).toBeNull();
    // The only Java mention is the generic java-conventions skill line of the code stages (Phase 5.4);
    // A check answers its Checks session, which writes the combined report (ADR-0090): no stage writes into `{review folder}` itself.
    for (const stage of STAGES) expect(stage.task.replace(/^For Java code \(\.java files\).*java-conventions skill.*$/m, '')).not.toMatch(/\{(pbi|pbi title|pr repos|code repos|env folder)\}|PBI|Jira|Figma|java/i);
    expect(STAGES.filter((stage) => stage.task.includes('{review folder}')).map((stage) => stage.name)).toEqual([]);
  });
});

describe('changeStep (schema-aware)', () => {
  it('follows the default scale on the tdd-workflow order', () => {
    expect(changeStep({ present: [] })).toBe(-1);
    expect(changeStep({ present: ['clarify'] })).toBe(0);
    expect(changeStep({ present: ['clarify', 'proposal'] })).toBe(1);
    expect(changeStep({ present: ['proposal', 'design'] })).toBe(2);
    expect(changeStep({ present: ['proposal', 'design', 'review', 'tasks'], tasks: { done: 1, total: 3 } })).toBe(3);
    expect(changeStep({ present: ['tasks'], tasks: { done: 3, total: 3 } })).toBe(4);
    expect(changeStep({ present: ['tasks', 'verify'], tasks: { done: 1, total: 3 } })).toBe(4);
    expect(changeStep({ archived: true, present: [] })).toBe(5);
  });

  it('uses the last planning artifact when a schema has no design', () => {
    expect(changeStep({ present: ['proposal'], artifacts: ['proposal', 'tasks'] })).toBe(2);
    expect(changeStep({ present: ['proposal', 'specs', 'design'], artifacts: DEFAULT_SCHEMA })).toBe(2);
    expect(changeStep({ present: ['proposal', 'specs'], artifacts: DEFAULT_SCHEMA })).toBe(1);
  });
});

describe('skills', () => {
  it('each stage takes the skill whose name has the stage word, and Propose falls back to the OpenSpec name', () => {
    const by = (name: string, saved?: string) => resolveStageSkill(stageByName(name)!, skills, saved);
    expect(by('Apply').skill?.name).toBe('openspec-apply-change');
    expect(by('Apply').matchedBy).toBe('name has "apply"');
    expect(by('Propose').skill?.name).toBe('openspec-propose');
    expect(by('Update change').skill).toBeNull();
  });

  it('a saved choice wins, "" means a plain session, and a choice that is gone is ignored', () => {
    const apply = stageByName('Apply')!;
    expect(resolveStageSkill(apply, skills, 'pr-review').skill?.name).toBe('pr-review');
    expect(resolveStageSkill(apply, skills, '').plain).toBe(true);
    expect(resolveStageSkill(apply, skills, 'gone').skill?.name).toBe('openspec-apply-change');
    expect(resolveStageSkill(apply, skills, 'openspec-apply-old').skill?.name).toBe('openspec-apply-change');
    expect(resolveStageSkill(apply, [], undefined).skill).toBeNull();
  });

  it('the folder\'s own skills win over library ones with the same word', () => {
    const list = [skill('openspec-review-x', 'user'), skill('openspec-review-change', 'project')];
    expect(resolveStageSkill(stageByName('Review')!, list).skill?.name).toBe('openspec-review-change');
  });
});

describe('model and preset defaults', () => {
  it('Propose, Review and Code review use the strong tier; the rest the normal one; no model id is hard-coded', () => {
    const defaults = normalizeStageDefaults({ strong: { model: 'openrouter/strong', thinking: 'xhigh' }, normal: { model: '  ' } });
    expect(stageDefaults('Propose', defaults)).toEqual({ presetId: null, model: 'openrouter/strong', thinking: 'xhigh', tier: 'strong' });
    expect(stageDefaults('Review', defaults).tier).toBe('strong');
    expect(stageDefaults('Code review', defaults)).toEqual({ presetId: 'code-reviewer', model: 'openrouter/strong', thinking: 'xhigh', tier: 'strong' });
    expect(stageDefaults('E2E Validation', defaults)).toEqual({ presetId: 'code-reviewer', model: 'openrouter/strong', thinking: 'xhigh', tier: 'strong' });
    expect(stageDefaults('Apply', defaults)).toEqual({ presetId: null, model: null, thinking: 'medium', tier: 'normal' });
    expect(stageDefaults('Apply')).toEqual({ presetId: null, model: null, thinking: 'medium', tier: 'normal' });
    expect(stageDefaults('Propose').model).toBeNull();
  });
});

describe('next stage and Next button', () => {
  it('follows the change: Propose, Review once the design exists, Apply while tasks are open, Archive after, none once archived', () => {
    const next = (change: StageChange) => STAGES[nextStageIndex(change) ?? -1]?.name;
    expect([-1, 0, 1, 2, 3, 4].map((step) => next({ step }))).toEqual(['Propose', 'Propose', 'Propose', 'Review', 'Apply', 'Archive']);
    expect(nextStageIndex({ step: 5, allDone: true })).toBeNull();
    const change = { step: 3, label: 'Applying', tasks: { done: 14, total: 20 } };
    expect(nextStepText(stageByName('Apply')!, change)).toBe('Apply the remaining 6 tasks');
    expect(stepSubLabel(change, 1)).toBe('14/20 tasks');
    expect(stepSubLabel(change, 2)).toBe('after Apply');
    expect(stepSubLabel({ step: 4, label: 'Ready to verify', files: [{ id: 'verify', present: true }] }, 2)).toBe('ready to archive');
    expect(stepSubLabel(change, 0)).toBe('done');
  });

  it('verifies once the tasks are done (when the schema has verify)', () => {
    expect([-1, 1, 2, 3].map((step) => nextAction({ step })?.name)).toEqual(['Propose', 'Propose', 'Review', 'Apply']);
    expect(nextAction({ step: 4, files: [] })).toEqual({ name: 'Apply', text: 'Verify the change' });
    expect(nextAction({ step: 4, files: [{ id: 'verify', present: true }] })?.name).toBe('Archive');
    expect(nextAction({ step: 4, files: [], artifacts: DEFAULT_SCHEMA })?.name).toBe('Archive');
    expect(nextAction({ step: 5, allDone: true })).toBeNull();
  });
});

describe('Next: checks, then Sync, then Archive', () => {
  const ready: StageChange = { step: 4, files: [{ id: 'specs', present: true }, { id: 'verify', present: true }] };
  const check = (name: string, run: CheckState['run'], extra: Partial<CheckState> = {}): CheckState => ({ name, icon: null, run, enabled: true, waitText: null, running: null, ...extra });
  const never = { kind: 'never' } as const;
  const fresh = { kind: 'fresh', at: '2026-12-01T10:00:00Z', sessionId: 's' } as const;
  const stale = { kind: 'stale', at: '2026-12-01T10:00:00Z', sessionId: 's', changedAt: '2026-12-02T10:00:00Z', sources: ['x'] } as const;

  it('runs the checks that never ran or are out of date before anything else', () => {
    expect(nextAction(ready, { checks: [check('Code review', never), check('Code quality', stale)] })).toEqual({ name: 'Code review', text: 'Run code checks', checks: ['Code review', 'Code quality'] });
    expect(nextAction(ready, { checks: [check('Code review', fresh), check('Code quality', stale)] })).toEqual({ name: 'Code quality', text: 'Run Code quality', checks: ['Code quality'] });
    // A check that works now keeps Next on the checks, so Sync does not jump the queue.
    const working = check('Code review', fresh, { running: { sessionId: 'r', state: 'running' }, enabled: false });
    expect(nextAction(ready, { checks: [working, check('Code quality', never, { enabled: false })] })?.name).toBe('Code review');
  });

  it('syncs the specs before it archives, and archives when there is nothing to sync', () => {
    const fine = [check('Code review', fresh), check('Code quality', fresh)];
    expect(nextAction(ready, { checks: fine })).toEqual({ name: 'Sync', text: 'Sync the specs' });
    expect(nextAction(ready, { checks: fine, synced: true })?.name).toBe('Archive');
    expect(nextAction({ step: 4, files: [{ id: 'verify', present: true }] }, { checks: fine })?.name).toBe('Archive');
    // Without what it needs to know, Next goes on as before.
    expect(nextAction({ step: 4, files: [{ id: 'verify', present: true }] })?.name).toBe('Archive');
  });

  it('archives a synced change even when a check never ran or went out of date, and keeps the checks first without specs', () => {
    const pending = [check('Code review', never), check('Code quality', stale)];
    expect(nextAction(ready, { checks: pending, synced: true })).toEqual({ name: 'Archive', text: 'Archive the change' });
    // A schema without specs never syncs: the checks still come before Archive.
    const noSpecs: StageChange = { step: 4, files: [{ id: 'verify', present: true }] };
    expect(nextAction(noSpecs, { checks: pending, synced: true })).toEqual({ name: 'Code review', text: 'Run code checks', checks: ['Code review', 'Code quality'] });
  });

  it('verifies first, and the checks wait for the code: tasks left means Apply', () => {
    expect(nextAction({ step: 4, files: [] }, { checks: [check('Code review', never)] })?.name).toBe('Apply');
    expect(nextAction({ step: 3, tasks: { done: 1, total: 2 } }, { checks: [check('Code review', never)] })?.name).toBe('Apply');
  });

  it('stageView hands Next the checks, and knows a finished Sync from a failed or running one', () => {
    const session = (id: string, state: SessionSummary['state']): SessionSummary => ({
      id, scopeId: 's', title: id, kind: 'work', state, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', cwd: '/', costUsd: 0, tokens: 0,
      openspec: { change: 'c', stage: 'Sync' },
    });
    const fine = [check('Code review', fresh), check('Code quality', fresh)];
    expect(stageView(ready, [], STAGES, [], [check('Code review', never), check('Code quality', never)]).next)
      .toEqual({ name: 'Code review', text: 'Run code checks', enabled: true, waitText: null, checks: ['Code review', 'Code quality'] });
    expect(stageView(ready, [], STAGES, [], fine).next).toMatchObject({ name: 'Sync', enabled: true });
    expect(stageView(ready, [session('a', 'error')], STAGES, [], fine).next?.name).toBe('Sync');
    expect(stageView(ready, [session('b', 'running')], STAGES, [], fine).next).toMatchObject({ name: 'Sync', enabled: false });
    expect(stageView(ready, [session('c', 'idle')], STAGES, [], fine).next?.name).toBe('Archive');
    const syncedPending = stageView(ready, [session('c', 'idle')], STAGES, [], [check('Code review', never), check('Code quality', never)]).next;
    expect(syncedPending?.name).toBe('Archive');
    expect(syncedPending?.checks).toBeUndefined();
  });
});

describe('gates', () => {
  it('actions are enabled in sequence', () => {
    const on = (change: StageChange, busy?: boolean) => ['Propose', 'Review', 'Apply', 'Update change', 'Sync', 'Archive'].filter((n) => actionEnabled(n, change, busy));
    expect(on(noChange('c'))).toEqual(['Propose']);
    expect(on(at(1))).toEqual(['Propose']);
    expect(on(at(2))).toEqual(['Propose', 'Review']);
    expect(on(at(3, { review: APPROVED }))).toEqual(['Propose', 'Review', 'Apply']);
    expect(on(at(4))).toEqual(['Propose', 'Review', 'Apply', 'Update change', 'Sync']);
    expect(on(at(4, { files: [{ id: 'verify', present: true }] }))).toEqual(['Propose', 'Review', 'Apply', 'Update change', 'Sync', 'Archive']);
    expect(on(at(4, { artifacts: DEFAULT_SCHEMA }))).toContain('Archive');
    expect(on(at(4), true)).toEqual([]);
    expect(on(at(5, { allDone: true }))).toEqual([]);
  });

  it('only the same stage twice, or Archive under any working session, clashes; checks run side by side', () => {
    expect(actionClashes('Apply', new Set(['Code review']))).toBe(false);
    expect(actionClashes('Apply', new Set(['Apply']))).toBe(true);
    expect(actionClashes('Archive', new Set(['Code review']))).toBe(true);
    expect(actionClashes('Archive', new Set())).toBe(false);
    expect(actionClashes('Code quality', new Set(['Code review']))).toBe(false);
    expect(actionClashes('Code review', new Set(['Code review']))).toBe(true);
    expect(clashText('Archive', new Set(['Code review']))).toMatch(/moves the change folder away/);
    expect(actionEnabled('Update change', at(4), actionClashes('Update change', new Set(['Apply'])))).toBe(true);
  });

  it('the code checks wait for tasks.md and run on the Apply step', () => {
    for (const name of ['E2E Validation', 'Code review', 'Code quality']) {
      expect(actionEnabled(name, at(2))).toBe(false);
      expect(actionEnabled(name, at(3))).toBe(true);
      expect(stepOfStage(name, at(3))).toBe(1);
      expect(actionWaitText(name, at(2))).toMatch(/run Apply first/);
    }
  });

  it('Apply waits for a passed review, until it started or the user overrides', () => {
    const ready = at(3, { tasks: { done: 0, total: 5 } });
    const lock = (review: StageChange['review'], extra: Partial<StageChange> = {}) => reviewGate({ ...ready, ...(review ? { review } : {}), ...extra });
    expect(lock(null)).toMatch(/no review\.md/);
    expect(lock({ verdict: null, changesApplied: null, passed: false })).toMatch(/no "VERDICT:" line/);
    expect(lock({ verdict: 'REVISE', changesApplied: 'n/a', passed: false })).toMatch(/REVISE/);
    expect(lock({ verdict: 'APPROVE_WITH_CHANGES', changesApplied: 'no', passed: false })).toMatch(/CHANGES_APPLIED/);
    expect(lock(APPROVED)).toBeNull();
    expect(lock({ verdict: 'APPROVE_WITH_CHANGES', changesApplied: 'yes', passed: true })).toBeNull();
    expect(lock(null, { reviewOverride: true })).toBeNull();
    expect(lock(null, { tasks: { done: 1, total: 5 } })).toBeNull();
    expect(lock(null, { artifacts: DEFAULT_SCHEMA })).toBeNull();
    expect(actionEnabled('Apply', ready)).toBe(false);
    expect(actionWaitText('Apply', ready)).toMatch(/no review\.md/);
    expect(actionEnabled('Apply', { ...ready, reviewOverride: true })).toBe(true);
    expect(actionWaitText('Apply', at(2))).toMatch(/run Review/);
  });

  it('a coordinating agent starts a stage only when its button would be available (Update change also after the review)', () => {
    const ready = at(3, { tasks: { done: 0, total: 5 } });
    expect(coordinationGate('Propose', noChange('c'))).toBeNull();
    expect(coordinationGate('Review', noChange('c'))).toMatch(/design first/);
    expect(coordinationGate('Review', at(2))).toBeNull();
    expect(coordinationGate('Apply', { ...ready, review: { verdict: 'REVISE', changesApplied: 'n/a', passed: false } })).toMatch(/REVISE/);
    expect(coordinationGate('Apply', { ...ready, review: APPROVED })).toBeNull();
    expect(coordinationGate('Apply', at(2))).toMatch(/needs tasks\.md/);
    expect(coordinationGate('Update change', at(3))).toBeNull();
    expect(coordinationGate('Update change', at(1))).toBeTruthy();
    expect(coordinationGate('Archive', { ...ready, allDone: true })).toMatch(/already archived/);
  });

  it('completed actions are revisitable, not future actions', () => {
    expect(actionRevisitable('Propose', noChange('c'))).toBe(false);
    expect(actionRevisitable('Propose', at(2))).toBe(false);
    expect(actionRevisitable('Propose', at(3))).toBe(true);
    expect(actionRevisitable('Review', at(3))).toBe(true);
    expect(actionRevisitable('Apply', at(3))).toBe(false);
    expect(actionRevisitable('Apply', at(4))).toBe(true);
    expect(actionRevisitable('Update change', at(4))).toBe(false);
    expect(actionRevisitable('Sync', at(4))).toBe(false);
    expect(actionRevisitable('Propose', at(5, { allDone: true }))).toBe(false);
  });
});

describe('activity', () => {
  it('a running stage session marks its step, and a question wins over a running session on the same step', () => {
    const none = noChange('c');
    const propose = stepActivity([{ sessionId: 'a', stage: 'Propose', kind: 'running' }, { sessionId: 'b', stage: null, kind: 'idle' }], none);
    expect([...propose.keys()]).toEqual([0]);
    expect(stepSubLabel(none, 0)).toBe('not started');
    const applying = at(3, { tasks: { done: 1, total: 4 } });
    const map = stepActivity([
      { sessionId: 'a', stage: 'Apply', kind: 'running' },
      { sessionId: 'b', stage: null, kind: 'needs' },
      { sessionId: 'c', stage: 'Sync', kind: 'running' },
      { sessionId: 'd', stage: 'Update change', kind: 'running' },
    ], applying);
    expect(map.get(1)).toMatchObject({ sessionId: 'b', kind: 'needs' });
    expect(map.get(2)?.sessionId).toBe('c');
    expect(stepActivity([{ sessionId: 'd', stage: 'Update change', kind: 'running' }], at(0)).has(1)).toBe(true);
  });

  it('stageRuns keeps each working stage apart; a question wins', () => {
    const runs = stageRuns([
      { sessionId: 'a', stage: 'Code review', kind: 'running' },
      { sessionId: 'b', stage: 'Code quality', kind: 'running' },
      { sessionId: 'c', stage: 'Code review', kind: 'needs' },
      { sessionId: 'd', stage: null, kind: 'running' },
      { sessionId: 'e', stage: 'Apply', kind: 'idle' },
    ]);
    expect([...runs.keys()]).toEqual(['Code review', 'Code quality']);
    expect(runs.get('Code review')?.sessionId).toBe('c');
  });

  it('latestStageSessions keeps the newest session that still exists for each stage', () => {
    const latest = latestStageSessions([
      { sessionId: 'a', stage: 'Code review', at: 10 },
      { sessionId: 'b', stage: 'Code review', at: 30 },
      { sessionId: 'c', stage: 'Code review', at: 20 },
      { sessionId: 'd', stage: 'Code quality', at: 50, archived: true },
      { sessionId: 'e', stage: null, at: 60 },
    ]);
    expect([...latest.keys()]).toEqual(['Code review']);
    expect(latest.get('Code review')?.sessionId).toBe('b');
  });

  it('the task checklist matters only while a session applies or updates the change', () => {
    const one = (stage: string, step = 3) => stepActivity([{ sessionId: 'a', stage, kind: 'running' }], at(step));
    expect(tasksPhaseActive(one('Apply'))).toBe(true);
    expect(tasksPhaseActive(one('Apply', 4))).toBe(true);
    expect(tasksPhaseActive(one('Update change'))).toBe(true);
    expect(tasksPhaseActive(one('Propose', 0))).toBe(false);
    expect(tasksPhaseActive(new Map())).toBe(false);
  });
});

describe('prompts', () => {
  const vars = stageVariables({
    change: { step: 3, tasks: { done: 14, total: 20 } },
    name: 'add-rounding',
    title: 'Add price rounding',
    skill: { name: 'openspec-apply-change' },
    branch: 'feature/add-rounding',
    store: 'pricing-specs',
  });

  it('the full prompt names the change and fills the new variables', () => {
    const text = composeStagePrompt(stageByName('Apply')!, { skill: { name: 'openspec-apply-change' }, vars });
    expect(text).toMatch(/^Use the openspec-apply-change skill for change add-rounding \("Add price rounding"\)\./);
    expect(text).toMatch(/Apply the 6 remaining tasks in tasks\.md of add-rounding/);
    expect(text).toContain(`The code is in ${DEFAULT_TARGET_REPOS}.`);
    expect(composeStagePrompt(stageByName('Sync')!, { skill: null, vars })).toMatch(/^Work on change add-rounding/);
    expect(composeStagePrompt(stageByName('Sync')!, { template: 'Check {unknown} {change} in {store}', skill: null, vars })).toMatch(/Check \{unknown\} add-rounding in pricing-specs/);
    // A forced skill is named by the skill prompt, so the first line does not name it again.
    expect(composeStagePrompt(stageByName('Apply')!, { skill: { name: 'openspec-apply-change' }, vars, picked: true })).toMatch(/^Work on change add-rounding \("Add price rounding"\)\./);
    expect(stageVariables({ change: null, name: 'x', title: 'x' })['change title']).toBe('');
  });

  it('the branch is told to Propose and Apply, unless the template uses it, and never to Archive', () => {
    expect(composeStagePrompt(stageByName('Apply')!, { skill: null, vars })).toMatch(/on branch feature\/add-rounding: work on that branch and do not create another one\./);
    expect(composeStagePrompt(stageByName('Propose')!, { skill: null, vars })).toMatch(/work on that branch/);
    expect(composeStagePrompt(stageByName('Apply')!, { template: 'Branch: {branch}', skill: null, vars })).not.toMatch(/do not create another one/);
    expect(composeStagePrompt(stageByName('Archive')!, { skill: null, vars })).not.toMatch(/branch/i);
    const bare = stageVariables({ change: noChange('c'), name: 'c' });
    expect(composeStagePrompt(stageByName('Apply')!, { skill: null, vars: bare })).not.toMatch(/branch/i);
  });

  it('Review writes the review and the tasks that unlock Apply', () => {
    const prompt = composeStagePrompt(stageByName('Review')!, { skill: null, vars });
    expect(prompt).toMatch(/Review add-rounding from what is on disk/);
    expect(prompt).toMatch(/review\.md[\s\S]*VERDICT[\s\S]*CHANGES_APPLIED/);
    expect(prompt).toMatch(/tasks\.md/);
    expect(stepOfStage('Review', at(2))).toBe(0);
    expect(resolveStageSkill(stageByName('Review')!, [{ name: 'openspec-review-change', origin: 'project' }]).skill?.name).toBe('openspec-review-change');
  });

  it('Propose asks first with ask_user, and every code check only reports', () => {
    expect(composeStagePrompt(stageByName('Propose')!, { skill: null, vars })).toMatch(/ask_user[\s\S]*Affected repos/);
    const review = composeStagePrompt(stageByName('Code review')!, { skill: null, vars });
    expect(review).toMatch(/Report only: do not change any code/);
    expect(review).toMatch(/APPROVE, APPROVE_WITH_CHANGES or REVISE/);
    const security = composeStagePrompt(stageByName('Code security')!, { skill: null, vars });
    expect(security).toMatch(/OWASP Top 10[\s\S]*injection[\s\S]*secrets/);
    expect(security).toMatch(/Report only: do not change any code/);
    expect(composeStagePrompt(stageByName('Code quality')!, { skill: null, vars })).toMatch(/Report only: do not fix anything, do not commit/);
  });

  it('E2E Validation drives the product in a browser with the ui_* tools and only reports', () => {
    const e2e = composeStagePrompt(stageByName('E2E Validation')!, { skill: null, vars });
    expect(e2e).toMatch(/ui_open[\s\S]*ui_snapshot[\s\S]*ui_act[\s\S]*ui_assert[\s\S]*ui_logs[\s\S]*ui_screenshot/);
    expect(e2e).toMatch(/Report only: do not change a tracked file and do not commit/);
    expect(e2e).toMatch(/narrow width[\s\S]*keyboard path[\s\S]*returning user/);
    // It obeys the repo's own rules and never touches the app the user is working in.
    expect(e2e).toMatch(/README or AGENTS\.md/);
    expect(e2e).toMatch(/Never attach to, restart or write into the app or the data folder the user is working in/);
    expect(e2e).toMatch(/npm run dev:fake/);
  });

  it('leaves no step for the user to complete in the prompt itself', () => {
    expect(stageByName('Update change')!.task).toMatch(/Bring \{change\} up to date with the code/);
    for (const stage of STAGES) expect(`${stage.task} ${stage.context}`).not.toMatch(/ask me|my notes below/i);
  });

  it('a stage that already ran gets a follow-up prompt with only the context', () => {
    expect(stageFollowUp('Apply', at(3), 0)).toBeNull();
    expect(stageFollowUp('Propose', at(3), 0)?.reason).toBe('Propose is already done for this change');
    expect(stageFollowUp('Update change', at(4), 2)?.reason).toBe('2 earlier Update change sessions exist');
    expect(stageFollowUp('Apply', at(4), 1)?.reason).toBe('Apply is already done for this change, and 1 earlier Apply session exists');
    const followUp = stageFollowUp('Apply', at(4), 0)!;
    const text = composeFollowUpPrompt(stageByName('Apply')!, { skill: null, vars, followUp });
    expect(text).toMatch(/^Work on change add-rounding \("Add price rounding"\)\.\nApply already ran: Apply is already done for this change\. Read what is on disk and continue from it; do not start over\./);
    expect(text).toMatch(/tasks\.md \(6 left\)/);
    expect(text).toMatch(/work on that branch/);
    expect(text).not.toMatch(/Apply the 6 remaining tasks/);
    expect(text).not.toMatch(/ask me/i);
  });
});

describe('stageView', () => {
  const session = (id: string, stage: string | null, state: SessionSummary['state'], updatedAt: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
    id, scopeId: 's', title: id, kind: 'work', state, createdAt: updatedAt, updatedAt, cwd: '/', costUsd: 0, tokens: 0,
    openspec: { change: 'c', stage }, ...extra,
  });

  it('turns the rules and the tagged sessions into buttons, the Next action and activity', () => {
    const change = at(3, { tasks: { done: 0, total: 4 }, review: APPROVED });
    const view = stageView(change, [
      session('a', 'Propose', 'idle', '2026-12-01T10:00:00Z'),
      session('b', 'Code review', 'running', '2026-12-02T10:00:00Z'),
      session('z', 'Apply', 'idle', '2026-12-03T10:00:00Z', { archivedAt: '2026-12-03T11:00:00Z' }),
    ]);
    const by = (name: string) => view.actions.find((action) => action.name === name)!;
    expect(view.actions.map((a) => a.name)).toEqual(['Propose', 'Review', 'Open PR', 'Apply', 'Update change', 'E2E Validation', 'Code review', 'Code security', 'Code quality', 'Sync', 'Archive']);
    expect(by('Open PR')).toMatchObject({ kind: 'extra', enabled: true, icon: '🔀' });
    expect(by('Apply')).toMatchObject({ enabled: true, waitText: null, followUp: null, lastRun: null });
    expect(by('Propose').followUp?.reason).toBe('Propose is already done for this change, and 1 earlier Propose session exists');
    expect(by('Propose').lastRun?.sessionId).toBe('a');
    expect(by('Code review')).toMatchObject({ enabled: false, running: { sessionId: 'b', state: 'running' }, waitText: 'Code review is already running' });
    expect(by('Archive').waitText).toMatch(/other sessions of this change/);
    expect(view.next).toEqual({ name: 'Apply', text: 'Apply the remaining 4 tasks', enabled: true, waitText: null });
    expect(view.activity).toEqual([{ step: 'Apply', state: 'running', sessionId: 'b', stage: 'Code review' }]);
    expect(view.reviewGate).toBeNull();
    // A session with an open question waits on the user.
    const asking = stageView(change, [session('q', 'Apply', 'running', '2026-12-04T10:00:00Z', { hasQuestions: true })]);
    expect(asking.activity).toEqual([{ step: 'Apply', state: 'needs', sessionId: 'q', stage: 'Apply' }]);
    expect(asking.actions.find((action) => action.name === 'Apply')?.running).toEqual({ sessionId: 'q', state: 'needs' });
  });

  it('counts a Checks session as running each check it runs, and only those', () => {
    const change = at(4, { tasks: { done: 4, total: 4 }, review: APPROVED });
    const view = stageView(change, [session('k', CHECKS_STAGE, 'running', '2026-12-05T10:00:00Z', { openspec: { change: 'c', stage: CHECKS_STAGE, checks: ['Code review', 'Code security'] } })]);
    const by = (name: string) => view.actions.find((action) => action.name === name)!;
    expect(by('Code review').running).toEqual({ sessionId: 'k', state: 'running' });
    expect(by('Code security').running).toEqual({ sessionId: 'k', state: 'running' });
    expect(by('Code quality')).toMatchObject({ running: null, enabled: true });
    expect(by('Archive').enabled).toBe(false);
  });

  it('locks Apply behind a review that does not pass, and points Next at the review that unlocks it', () => {
    const view = stageView(at(3, { tasks: { done: 0, total: 4 }, review: { verdict: 'REVISE', changesApplied: 'n/a', passed: false } }), []);
    expect(view.next).toEqual({ name: 'Review', text: 'Fix the review findings', enabled: true, waitText: null });
    expect(view.actions.find((action) => action.name === 'Apply')).toMatchObject({ enabled: false, waitText: expect.stringMatching(/REVISE/) });
    expect(view.reviewGate).toMatch(/REVISE/);
    // Before tasks.md exists too; "Apply anyway" and a passing review go back to the normal order.
    const planned = (over: Partial<StageChange>) => nextAction(at(2, over))?.text;
    expect(planned({ review: { verdict: 'REVISE', changesApplied: 'n/a', passed: false } })).toBe('Fix the review findings');
    expect(planned({ review: { verdict: 'APPROVE_WITH_CHANGES', changesApplied: 'no', passed: false } })).toBe('Apply the review changes');
    expect(planned({ review: null })).toBe('Review the change and write the tasks');
    expect(nextAction(at(3, { tasks: { done: 0, total: 4 }, reviewOverride: true, review: { verdict: 'REVISE', changesApplied: 'n/a', passed: false } }))?.name).toBe('Apply');
  });
});

describe('stage settings', () => {
  it('keeps only valid fields of a stage choice', () => {
    expect(sanitizeStageSettings({
      Review: { model: ' openai/gpt-5 ', thinking: 'high', contextTier: 'long_context', contextLimit: -3, junk: 1 },
      Empty: { model: '' },
      Max: { contextLimit: null },
    })).toEqual({
      Review: { model: 'openai/gpt-5', thinking: 'high', contextTier: 'long_context' },
      Max: { contextLimit: null },
    });
    expect(sanitizeStageSettings([1, 2])).toEqual({});
  });

  it('reads a choice saved under a stage\'s old name as the renamed stage, and lets the new name win', () => {
    expect(sanitizeStageSettings({ 'Feature env': { model: 'a/m', thinking: 'high' } })).toEqual({ 'K8s env': { model: 'a/m', thinking: 'high' } });
    expect(sanitizeStageSettings({ 'Feature env': { model: 'a/m' }, 'K8s env': { thinking: 'low' } })).toEqual({ 'K8s env': { thinking: 'low' } });
  });

  it('lets the workspace win per field over the global choice', () => {
    const global = { Review: { model: 'a/m1', thinking: 'low' } };
    const scope = { Review: { model: 'b/m2' } };
    expect(stageChoice('Review', global, scope)).toEqual({ model: 'b/m2', thinking: 'low' });
    expect(stageChoice('Review', global, null)).toEqual({ model: 'a/m1', thinking: 'low' });
    expect(stageChoice('Apply', global, scope)).toEqual({});
  });
});
