import { describe, expect, it } from 'vitest';
import type { ArtifactInfo, CheckState, Invalidation, StageAction } from '@howlness/protocol';
import { checkAction, nextStepCandidates, type CandidateInput } from '../../src/features/openspec/next-candidates.js';

const STAGES = ['Propose', 'Review', 'Open PR', 'Apply', 'Update change', 'E2E Validation', 'Code review', 'Code quality', 'Sync', 'Archive'];
const actions = (over: Record<string, Partial<StageAction>> = {}): StageAction[] => STAGES.map((name) => ({
  name, step: 'Apply', kind: 'run', icon: null, enabled: true, waitText: null, running: null, lastRun: null, followUp: null, ...over[name],
}));
const artifacts = (ids: string[], present = ids): ArtifactInfo[] => ids.map((id) => ({ id, generates: `${id}.md`, present: present.includes(id), paths: present.includes(id) ? [`c/${id}.md`] : [] }));
const check = (name: string, kind: 'never' | 'fresh' | 'stale', over: Partial<CheckState> = {}): CheckState => ({
  name, icon: null, enabled: true, waitText: null, running: null,
  run: kind === 'never' ? { kind } : kind === 'fresh' ? { kind, at: 'a', sessionId: 's' } : { kind, at: 'a', sessionId: 's', changedAt: 'b', sources: ['api'] },
  ...over,
});
const fact = (artifact: Invalidation['artifact'], state: Invalidation['state'], over: Partial<Invalidation> = {}): Invalidation => ({ artifact, state, cause: `${artifact} is ${state}.`, since: null, ...over });

const input = (over: Partial<CandidateInput> & { done?: number; total?: number; acts?: Record<string, Partial<StageAction>> } = {}): CandidateInput => ({
  stage: null,
  role: 'change master',
  checks: [],
  invalidations: [],
  lastEvent: null,
  ...over,
  detail: {
    step: 'Apply', archived: false, actions: actions(over.acts), review: { verdict: 'APPROVE', changesApplied: null, passed: true }, reviewGate: null, reviewOverride: false,
    taskList: null, tasks: { done: over.done ?? 5, total: over.total ?? 5 }, artifacts: artifacts(['proposal', 'specs', 'tasks', 'review']), next: null,
    ...over.detail,
  },
});
const kinds = (list: ReturnType<typeof nextStepCandidates>) => list.map((item) => ('stage' in item.action && item.action.kind === 'openspec_stage' ? `stage:${item.action.stage}` : item.action.kind));

describe('next-step rule table', () => {
  it('ranks Update change first when code moved on from the specs', () => {
    const list = nextStepCandidates(input({
      invalidations: [fact('specs', 'stale', { repo: 'api', cause: 'The code in api changed after the delta specs: they may need Update change.' }), fact('code-check', 'stale', { name: 'Code Review' })],
      checks: [check('Code Review', 'stale')],
      lastEvent: { kind: 'code_edited', stage: 'Apply', repos: ['api'] },
    }));
    expect(kinds(list)).toEqual(['openspec_update_change', 'stage:Code Review']);
    expect(list[0]!.reason).toMatch(/may need Update change/);
  });

  it('puts the checks still to run first once a check finished, and leaves a fresh one out', () => {
    const checks = [check('Code review', 'fresh'), check('E2E Validation', 'never'), check('SonarQube', 'stale')];
    const after = (stage: string) => nextStepCandidates(input({ checks, lastEvent: { kind: 'stage_finished', stage } }));
    const quiet = nextStepCandidates(input({ checks }));
    const score = (list: ReturnType<typeof nextStepCandidates>, label: string) => list.find((item) => item.label === label)!.score;
    expect(after('Code review').map((item) => item.label)).toEqual(['Run SonarQube', 'Run E2E Validation']);
    expect(score(after('Code review'), 'Run E2E Validation')).toBeGreaterThan(score(quiet, 'Run E2E Validation'));
    expect(score(after('Propose'), 'Run E2E Validation')).toBe(score(quiet, 'Run E2E Validation'));
    expect(checkAction('E2E Validation')).toEqual({ kind: 'openspec_stage', stage: 'E2E Validation' });
    // The merged check names the stages it runs: either finishing counts.
    const merged = nextStepCandidates(input({ checks: [check('Code Review', 'fresh', { stages: ['Code quality', 'Code review'] }), check('E2E Validation', 'never')], lastEvent: { kind: 'stage_finished', stage: 'Code review' } }));
    expect(score(merged, 'Run E2E Validation')).toBeGreaterThan(score(quiet, 'Run E2E Validation'));
  });

  it('offers a check that never ran only once a task is done', () => {
    const checks = [check('Code Review', 'never'), check('SonarQube', 'never')];
    expect(nextStepCandidates(input({ done: 0, checks })).map((item) => item.label)).toEqual(['Start Apply']);
    expect(nextStepCandidates(input({ done: 1, checks })).map((item) => item.label)).toEqual(['Continue Apply (4 left)', 'Run Code Review', 'Run SonarQube']);
  });

  it('offers Update change after code edits outside Apply even while tasks are open', () => {
    const outside = nextStepCandidates(input({ done: 2, lastEvent: { kind: 'code_edited', stage: null, repos: ['api'] } }));
    expect(kinds(outside)[0]).toBe('openspec_update_change');
    const inApply = nextStepCandidates(input({ done: 2, stage: 'Apply', role: 'stage', acts: { Apply: { enabled: false, running: { sessionId: 'a', state: 'running' } } }, lastEvent: { kind: 'code_edited', stage: 'Apply', repos: ['api'] } }));
    expect(kinds(inApply)).not.toContain('openspec_update_change');
  });

  it('never offers building the change while it is in its Propose step', () => {
    const list = nextStepCandidates(input({
      detail: { step: 'Propose', review: null, artifacts: artifacts(['proposal', 'specs', 'tasks', 'review'], ['proposal', 'specs']) } as CandidateInput['detail'],
      invalidations: [fact('specs', 'stale'), fact('code-check', 'stale', { name: 'Code Review' })],
      checks: [check('Code Review', 'stale')],
      lastEvent: { kind: 'stage_finished', stage: 'Propose' },
    }));
    expect(kinds(list)).toEqual(['openspec_review']);
    expect(list[0]!.label).toBe('Start Review');
    const stale = nextStepCandidates(input({ detail: { step: 'Propose' } as CandidateInput['detail'], invalidations: [fact('review', 'stale')] }));
    expect(stale.map((item) => item.label)).toEqual(['Re-run Review']);
  });

  it('leads out of a review that does not pass, before and after tasks.md exists', () => {
    const revise = { verdict: 'REVISE', changesApplied: 'n/a', passed: false } as const;
    const planning = nextStepCandidates(input({ done: 0, detail: { step: 'Propose', review: revise } as unknown as CandidateInput['detail'] }));
    expect(planning.map((item) => item.label)).toEqual(['Fix the review findings']);
    expect(planning[0]!.reason).toMatch(/REVISE/);
    const locked = nextStepCandidates(input({
      done: 0, acts: { Apply: { enabled: false } },
      detail: { review: { ...revise, verdict: 'APPROVE_WITH_CHANGES', changesApplied: 'no' }, reviewGate: 'not applied yet' } as unknown as CandidateInput['detail'],
    }));
    expect(locked[0]).toMatchObject({ label: 'Apply the review changes', action: { kind: 'openspec_review' } });
    // The review session itself, a running review and "Apply anyway" are not sent round again.
    expect(nextStepCandidates(input({ done: 0, stage: 'Review', detail: { step: 'Propose', review: revise } as unknown as CandidateInput['detail'] }))).toEqual([]);
    expect(nextStepCandidates(input({ done: 0, detail: { step: 'Propose', review: revise, reviewOverride: true } as unknown as CandidateInput['detail'] }))).toEqual([]);
  });

  it('runs stale code checks before never-run ones, and maps each check to its action', () => {
    const list = nextStepCandidates(input({ done: 3, checks: [check('SonarQube', 'never'), check('Code Review', 'stale'), check('Code quality', 'fresh')] }));
    expect(kinds(list).slice(0, 2)).toEqual(['stage:Code Review', 'openspec_apply']);
    expect(kinds(list)).toContain('openspec_sonarqube');
    expect(checkAction('Code review')).toEqual({ kind: 'openspec_code_review' });
    expect(checkAction('E2E Validation')).toEqual({ kind: 'openspec_stage', stage: 'E2E Validation' });
    expect(checkAction('Code quality')).toEqual({ kind: 'openspec_code_quality' });
    expect(checkAction('Security scan')).toEqual({ kind: 'openspec_stage', stage: 'Security scan' });
  });

  it('offers E2E Validation once it never ran or went stale, as its own stage step', () => {
    const never = nextStepCandidates(input({ checks: [check('E2E Validation', 'never'), check('Code Review', 'never')] }));
    expect(kinds(never).slice(0, 2)).toEqual(['stage:E2E Validation', 'stage:Code Review']);
    expect(never[0]).toMatchObject({ label: 'Run E2E Validation', reason: 'E2E Validation has not run on this change yet.' });
    expect(kinds(nextStepCandidates(input({ checks: [check('E2E Validation', 'stale')] })))[0]).toBe('stage:E2E Validation');
    expect(nextStepCandidates(input({ checks: [check('E2E Validation', 'never', { enabled: false })] })).some((item) => item.label === 'Run E2E Validation')).toBe(false);
  });

  it('only offers what the stage buttons allow', () => {
    const list = nextStepCandidates(input({
      done: 3,
      invalidations: [fact('specs', 'stale'), fact('review', 'stale')],
      checks: [check('Code Review', 'stale', { enabled: false }), check('Code quality', 'never', { running: { sessionId: 'q', state: 'running' } })],
      acts: { 'Update change': { enabled: false }, Review: { running: { sessionId: 'r', state: 'running' } }, Apply: { enabled: false, waitText: 'review' } },
    }));
    expect(list).toEqual([]);
  });

  it('re-runs Review after Update change when the specs moved past review.md, and re-verifies newer code', () => {
    const list = nextStepCandidates(input({
      detail: { artifacts: artifacts(['proposal', 'specs', 'tasks', 'review', 'verify']) } as CandidateInput['detail'],
      invalidations: [fact('review', 'stale'), fact('verify', 'stale', { repo: 'api' })],
      lastEvent: { kind: 'stage_finished', stage: 'Update change' },
    }));
    expect(list.map((item) => item.label)).toEqual(['Re-run Review', 'Re-verify']);
  });

  it('asks a code-writing stage to fix failing CI and commit, and the Change Master to delegate', () => {
    const invalidations = [fact('ci', 'stale', { repo: 'api', cause: 'CI fails on #21 in api: unit.' }), fact('push', 'stale', { repo: 'api', cause: 'api: 1 commit not pushed.' })];
    const apply = nextStepCandidates(input({ stage: 'Apply', role: 'stage', invalidations, lastEvent: { kind: 'ci_changed', repo: 'api' } }));
    expect(apply.map((item) => item.label)).toEqual(['Fix CI in api', 'Commit and push']);
    expect(apply[0]!.action).toMatchObject({ kind: 'send_prompt' });
    const master = nextStepCandidates(input({ invalidations }));
    expect(master.map((item) => item.label)).toEqual(['Fix CI in api']);
    expect(master[0]!.action.kind === 'send_prompt' && master[0]!.action.prompt).toMatch(/delegate the fix/);
    const review = nextStepCandidates(input({ stage: 'Code review', role: 'stage', invalidations }));
    expect(review).toEqual([]);
  });

  it('keeps one order: a conflict, review comments, failing checks, then the change itself', () => {
    const repo = (over: object) => ({ name: 'api', pr: { number: 21, state: 'OPEN', base: 'main', ...over }, comments: { open: 2, byAuthor: [], sinceLastCommit: 0 } }) as unknown as NonNullable<CandidateInput['repos']>[number];
    const invalidations = [fact('specs', 'stale', { repo: 'api' }), fact('ci', 'stale', { repo: 'api', cause: 'CI fails on #21 in api: unit.' })];
    const list = nextStepCandidates(input({ invalidations, repos: [repo({ conflict: true })], lastEvent: { kind: 'ci_changed', repo: 'api' } }));
    expect(list.map((item) => item.label)).toEqual(['Let the agent resolve it', 'Handle the comments', 'Fix CI in api', 'Update change']);
    expect(list[0]!.reason).toBe('#21 in api conflicts with main');
    expect(nextStepCandidates(input({ repos: [repo({ conflict: true, state: 'MERGED' })] })).map((item) => item.label)).not.toContain('Let the agent resolve it');
  });

  it('puts Archive first with no check or Review step once Sync has finished, and keeps the checks before Sync', () => {
    const detail = { next: { name: 'Archive', text: 'Archive the change', enabled: true, waitText: null } } as CandidateInput['detail'];
    const synced = nextStepCandidates(input({
      synced: true,
      detail,
      checks: [check('SonarQube', 'never'), check('E2E Validation', 'never'), check('Code Review', 'stale')],
      invalidations: [fact('review', 'stale')],
    }));
    expect(synced.map((item) => [item.label, item.action.kind])).toEqual([['Archive change', 'openspec_next_stage']]);
    // Archive cannot start yet: nothing is offered (the graph still shows Archive, not offered), never a check after Sync.
    const blocked = nextStepCandidates(input({
      synced: true,
      detail: { next: { name: 'Archive', text: 'Archive the change', enabled: false, waitText: 'Archive is already running' } } as CandidateInput['detail'],
      checks: [check('SonarQube', 'never')],
      invalidations: [fact('review', 'stale')],
    }));
    expect(blocked).toEqual([]);
    // Before Sync the pending checks lead and Archive is not offered.
    const before = nextStepCandidates(input({ checks: [check('SonarQube', 'never'), check('E2E Validation', 'never')] }));
    expect(before.map((item) => item.label)).toEqual(['Run SonarQube', 'Run E2E Validation']);
  });

  it('suggests only Archive once Sync has finished, even while specs, verify and deploy are stale', () => {
    const repo = 'ACME/widget-planning-ui';
    const invalidations = [
      fact('specs', 'stale', { repo, cause: `The code in ${repo} changed after the delta specs and tasks.md were last updated: they may need Update change.` }),
      fact('verify', 'stale', { repo, cause: `The code in ${repo} changed after verify.md was written.` }),
      fact('deploy', 'stale', { repo, cause: `${repo} deploys on push and the work pushed there is newer than the K8s env links were last set.` }),
    ];
    const synced = nextStepCandidates(input({
      synced: true,
      detail: { next: { name: 'Archive', text: 'Archive the change', enabled: true, waitText: null } } as CandidateInput['detail'],
      invalidations,
      checks: [check('Code Review', 'stale')],
    }));
    expect(synced.map((item) => item.label)).toEqual(['Archive change']);
    expect(kinds(synced)).toEqual(['openspec_next_stage']);
    const blocked = nextStepCandidates(input({
      synced: true,
      detail: { next: { name: 'Archive', text: 'Archive the change', enabled: false, waitText: 'Archive is already running' } } as CandidateInput['detail'],
      invalidations,
      checks: [check('Code Review', 'stale')],
    }));
    expect(blocked).toEqual([]);
  });

  it('moves on to the pull request, then Sync and Archive, once nothing is due', () => {
    const ready = nextStepCandidates(input({ checks: [check('Code Review', 'fresh')], invalidations: [fact('specs', 'fresh')] }));
    expect(ready.map((item) => item.label)).toEqual(['Open PR']);
    const sync = nextStepCandidates(input({ acts: { 'Open PR': { enabled: false } }, detail: { next: { name: 'Sync', text: 'Sync the specs', enabled: true, waitText: null } } as CandidateInput['detail'] }));
    expect(sync.map((item) => [item.label, item.action.kind])).toEqual([['Sync specs', 'openspec_next_stage']]);
    const verify = nextStepCandidates(input({ detail: { artifacts: artifacts(['proposal', 'specs', 'tasks', 'verify'], ['proposal', 'specs', 'tasks']) } as CandidateInput['detail'] }));
    expect(verify.map((item) => item.label)).toEqual(['Verify the change']);
  });

  it('offers re-linking a deploying repo once CI passes, waiting for CI while it runs, and leaves failing CI to the Fix CI step', () => {
    const detail = { artifacts: artifacts(['proposal', 'specs', 'tasks', 'verify'], ['proposal', 'specs', 'tasks']) } as CandidateInput['detail'];
    const deploy = (state: Invalidation['state']) => fact('deploy', state, { repo: 'acme/api', cause: 'acme/api deploys on push and was pushed since the K8s env links were last set.' });
    const ready = nextStepCandidates(input({ detail, invalidations: [deploy('stale'), fact('ci', 'fresh', { repo: 'acme/api' })] }));
    expect(kinds(ready)[0]).toBe('openspec_relink_services');
    expect(ready[0]).toMatchObject({ label: 'Re-link k8s services' });
    const waiting = nextStepCandidates(input({ detail, invalidations: [deploy('unknown'), fact('ci', 'unknown', { repo: 'acme/api', cause: 'CI is still running on #21 in acme/api (2 pending).' })] }));
    expect(waiting[0]).toMatchObject({ label: 'Wait for CI, then re-link k8s services' });
    expect(waiting[0]!.action.kind).toBe('send_prompt');
    const failing = nextStepCandidates(input({ detail, stage: 'Apply', role: 'stage', invalidations: [deploy('unknown'), fact('ci', 'stale', { repo: 'acme/api' })] }));
    expect(kinds(failing)).toEqual(['send_prompt']);
    expect(failing[0]!.label).toBe('Fix CI in acme/api');
    const inApply = nextStepCandidates(input({ detail, stage: 'Apply', role: 'stage', invalidations: [deploy('stale')], acts: { Apply: { running: { sessionId: 'a', state: 'running' } } } }));
    expect(kinds(inApply)).not.toContain('openspec_relink_services');
    const fresh = nextStepCandidates(input({ detail, invalidations: [deploy('fresh')] }));
    expect(kinds(fresh)).not.toContain('openspec_relink_services');
    expect(kinds(fresh)).not.toContain('send_prompt');
  });

  it('offers marking a manually deployed repo, and waiting for CI before it', () => {
    const detail = { artifacts: artifacts(['proposal', 'specs', 'tasks', 'verify'], ['proposal', 'specs', 'tasks']) } as CandidateInput['detail'];
    const manual = (state: Invalidation['state']) => fact('deploy', state, { repo: 'acme/api', manual: true, cause: 'acme/api does not deploy on push: deploy it yourself, then mark it deployed.' });
    const ready = nextStepCandidates(input({ change: 'desk-booking', detail, invalidations: [manual('stale'), fact('ci', 'fresh', { repo: 'acme/api' })] }));
    expect(ready[0]).toMatchObject({ label: 'Mark acme/api as deployed', action: { kind: 'openspec_mark_deployed', repo: 'acme/api', change: 'desk-booking' } });
    const waiting = nextStepCandidates(input({ change: 'desk-booking', detail, invalidations: [manual('unknown'), fact('ci', 'unknown', { repo: 'acme/api' })] }));
    expect(waiting[0]).toMatchObject({ label: 'Wait for CI, then mark acme/api as deployed' });
    expect(waiting[0]!.action.kind).toBe('send_prompt');
  });

  it('puts the next Sync or Archive up once a pull request changed state', () => {
    const detail = { next: { name: 'Sync', text: 'Sync the specs', enabled: true, waitText: null } } as CandidateInput['detail'];
    const score = (lastEvent: CandidateInput['lastEvent']) => nextStepCandidates(input({ acts: { 'Open PR': { enabled: false } }, detail, lastEvent })).find((item) => item.label === 'Sync specs')!.score;
    expect(score({ kind: 'pr_changed', repo: 'acme/api' })).toBeGreaterThan(score(null));
  });

  it('offers nothing for an archived change, and never the asking stage itself', () => {
    expect(nextStepCandidates(input({ detail: { archived: true } as CandidateInput['detail'], invalidations: [fact('specs', 'stale')] }))).toEqual([]);
    const own = nextStepCandidates(input({ stage: 'Update change', role: 'stage', invalidations: [fact('specs', 'stale')] }));
    expect(kinds(own)).not.toContain('openspec_update_change');
  });

  it('is deterministic', () => {
    const state = input({ done: 2, checks: [check('Code Review', 'stale'), check('SonarQube', 'never')], invalidations: [fact('review', 'stale')] });
    expect(nextStepCandidates(state)).toEqual(nextStepCandidates(state));
  });
});
