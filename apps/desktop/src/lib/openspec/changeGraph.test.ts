import { describe, expect, it } from 'vitest';
import type { ChangeDetail, ChangeNextSteps, ChangeReport, ChangeRepos, CheckState, ChecksReport, LocalEnvStatus, NextStepCandidate, PullRequest, ReportRepo, ReportSpecs, StageAction, TargetRepo } from '@howlness/protocol';
import type { RelatedPrState } from '@howlness/protocol';
import { APPLY_NODE_ID, changeGraph, changeWideStage, CURRENT_IDLE_WORD, engineNext, focusNode, graphLaneHue, graphNext, graphNextChoices, linkHalfTone, linkId, liveRunAction, menuStagesOf, menuStepOf, nodeTip, panelDetailText, REPO_STEPS, SPECS_HUE, SPECS_LANE, SPECS_NODE_ID, SPECS_STEPS, stateWord, STATE_WORD, stepPanelActions, togglePick } from './changeGraph';

const action = (overrides: Partial<StageAction> & { name: string }): StageAction => ({
  step: 'Apply', kind: 'run', icon: null, enabled: false, waitText: null, running: null, lastRun: null, followUp: null, ...overrides,
});

const detail = (overrides: Partial<ChangeDetail> = {}): ChangeDetail => ({
  id: 'desk-412', name: 'desk-412', title: 'Show who booked each desk', archived: false, archivedOn: null,
  path: 'openspec/changes/desk-412', step: 'Apply', stepIndex: 1, label: 'Applying', tasks: { done: 12, total: 12 },
  review: { verdict: 'APPROVE', changesApplied: 'n/a', passed: true }, modifiedAt: null, reviewGate: null, reviewOverride: false,
  taskList: null, documents: [], deltas: [],
  artifacts: [{ id: 'proposal', generates: 'proposal.md', present: true, paths: ['proposal.md'] }],
  actions: [
    action({ name: 'Propose', step: 'Propose', enabled: true, lastRun: { sessionId: 'p1', at: '2026-12-01T00:00:00Z' } }),
    action({ name: 'Review', step: 'Propose', enabled: true }),
    action({ name: 'Apply', enabled: true, lastRun: { sessionId: 'a1', at: '2026-12-02T00:00:00Z' } }),
    action({ name: 'Update change', enabled: true }),
    action({ name: 'Open PR', enabled: true }),
    action({ name: 'Sync', step: 'Archive', enabled: false, waitText: 'every pull request must be merged' }),
    action({ name: 'Archive', step: 'Archive' }),
  ],
  next: null, activity: [], sessions: [],
  ...overrides,
});

const target = (name: string, overrides: Partial<TargetRepo> = {}): TargetRepo => ({
  name, self: false, source: 'change', scopeId: `scope-${name}`, scopeLabel: name, host: 'github.com', repo: `acme/${name}`,
  dir: `C:/w/${name}`, worktree: `C:/w/${name}`, state: 'ready', current: 'feat/desk-412', changed: 0, note: null, suggest: null, pr: null,
  ...overrides,
});

const repos = (...list: TargetRepo[]): ChangeRepos => ({
  change: 'desk-412', branch: 'feat/desk-412', branchSource: 'default', single: false, hasProposal: true, warning: null,
  store: { current: null, host: null, repo: null, pr: null }, repos: list, missing: 0,
});

/** A store that is a git repo with its own remote: the specs lane has something to read. */
const withStore = (value: ChangeRepos, store: Partial<ChangeRepos['store']> = {}): ChangeRepos => ({
  ...value, store: { current: 'feat/desk-412', host: 'github.com', repo: 'acme/specs', pr: null, ...store },
});

const reportRepo = (name: string, overrides: Partial<ReportRepo> = {}): ReportRepo => ({
  name, self: false, host: 'github.com', repo: `acme/${name}`, branch: 'feat/desk-412', current: 'feat/desk-412', pr: null,
  failingChecks: [], pendingChecks: 0, comments: null, local: { changed: 0, unpushed: 0, behind: 0 }, flags: [], ...overrides,
});

const report = (...list: ReportRepo[]): ChangeReport => ({
  change: 'desk-412', title: '', readAt: '', step: 'Apply', label: '', tasks: null, openSections: [], review: null,
  sessions: { total: 0, running: 0, waiting: 0 }, flags: [], repos: list, headline: { tone: 'ok', text: '' },
});

const pr = (overrides: Partial<NonNullable<ReportRepo['pr']>> = {}): NonNullable<ReportRepo['pr']> => ({
  number: 88, title: 'Show bookers', url: 'https://github.com/acme/desk-api/pull/88', state: 'OPEN', draft: false, review: null, ...overrides,
});

const stateOf = (graph: ReturnType<typeof changeGraph>, lane: string, step: string) => graph.lanes.find((item) => item.name === lane)!.nodes.find((item) => item.label === step)!;
const specsOf = (graph: ReturnType<typeof changeGraph>) => graph.start.find((item) => item.id === SPECS_NODE_ID)!;
const applyOf = (graph: ReturnType<typeof changeGraph>) => graph.start.find((item) => item.id === APPLY_NODE_ID)!;

describe('the specs lane', () => {
  const storePr: PullRequest = { number: 7, title: 'Specs for desk-412', url: 'https://github.com/acme/specs/pull/7', draft: false, state: 'OPEN' };
  const specsRead = (overrides: Partial<ReportSpecs> = {}): ReportSpecs => ({
    name: 'specs', self: true, host: 'github.com', repo: 'acme/specs', branch: 'feat/desk-412', current: 'feat/desk-412', pr: null,
    failingChecks: [], pendingChecks: 0, comments: null, local: { changed: 0, unpushed: 0, behind: 0 }, changeFiles: 0, ...overrides,
  });
  const withSpecs = (specs: ReportSpecs | null): ChangeReport => ({ ...report(), specs });
  const lane = (graph: ReturnType<typeof changeGraph>) => graph.lanes[0]!;

  it('is the first lane, with the code lanes\' steps but no Link', () => {
    const graph = changeGraph({ detail: detail(), repos: withStore(repos(target('desk-api'), target('desk-web'))), report: withSpecs(specsRead()) });
    expect(graph.lanes.map((item) => item.name)).toEqual([SPECS_LANE, 'desk-api', 'desk-web']);
    expect(graph.lanes.map((item) => item.kind)).toEqual(['specs', 'code', 'code']);
    expect(lane(graph).nodes.map((item) => item.label)).toEqual([...SPECS_STEPS]);
    expect(SPECS_STEPS).toEqual(['Commit', 'Push', 'PR', 'CI', 'Merge']);
    expect(lane(graph).links).toEqual([]);
    expect(SPECS_LANE).not.toContain(':');
  });

  it('is drawn before any code repo is picked, and keeps the empty hint for the code lanes', () => {
    const graph = changeGraph({ detail: detail(), repos: withStore(repos()), report: withSpecs(specsRead()) });
    expect(graph.lanes.map((item) => item.name)).toEqual([SPECS_LANE]);
    expect(graph.empty).toMatch(/no code repos/);
  });

  it('is not drawn when the store has no repo to read, or when a code lane is the store itself', () => {
    expect(changeGraph({ detail: detail(), repos: repos(target('desk-api')), report: withSpecs(null) }).lanes.map((item) => item.name)).toEqual(['desk-api']);
    const self = changeGraph({ detail: detail(), repos: withStore(repos(target('specs', { self: true }))), report: withSpecs(specsRead()) });
    expect(self.lanes.map((item) => item.name)).toEqual(['specs']);
    expect(self.lanes[0]).toMatchObject({ kind: 'code', holdsSpecs: true });
  });

  it('commits the change files with Open PR, then pushes, then opens the pull request', () => {
    const before = changeGraph({ detail: detail(), repos: withStore(repos()), report: withSpecs(specsRead({ changeFiles: 3 })) });
    expect(stateOf(before, SPECS_LANE, 'Commit')).toMatchObject({ state: 'current', badge: { text: '3' } });
    expect(stateOf(before, SPECS_LANE, 'Commit').actions[0]).toMatchObject({ kind: 'stage', stage: 'Open PR', label: 'Commit with Open PR', scope: 'change' });
    expect(stateOf(before, SPECS_LANE, 'PR')).toMatchObject({ state: 'todo' });
    expect(stateOf(before, SPECS_LANE, 'Merge').state).toBe('todo');

    const pushed = changeGraph({ detail: detail(), repos: withStore(repos()), report: withSpecs(specsRead({ local: { changed: 0, unpushed: 2, behind: 0 } })) });
    expect(stateOf(pushed, SPECS_LANE, 'Commit').state).toBe('done');
    expect(stateOf(pushed, SPECS_LANE, 'Push')).toMatchObject({ state: 'current', badge: { text: '↑2' } });
    expect(stateOf(pushed, SPECS_LANE, 'Push').actions[0]).toMatchObject({ stage: 'Open PR', label: 'Push with Open PR' });
  });

  it('reads the store\'s PR and CI like a code lane\'s, and offers no Link or env step', () => {
    const graph = changeGraph({
      detail: detail(), repos: withStore(repos(target('desk-api'))),
      report: withSpecs(specsRead({ pr: pr({ number: 7 }), failingChecks: ['lint'] })),
    });
    expect(stateOf(graph, SPECS_LANE, 'Commit').state).toBe('done');
    expect(stateOf(graph, SPECS_LANE, 'Push').state).toBe('done');
    expect(stateOf(graph, SPECS_LANE, 'PR').actions[0]).toMatchObject({ kind: 'url', label: 'Open #7 on GitHub' });
    expect(stateOf(graph, SPECS_LANE, 'CI')).toMatchObject({ state: 'failed', badge: { text: '1' } });
    expect(lane(graph).nodes.some((item) => item.linkEnv)).toBe(false);
  });

  it('is done when the store\'s pull request is merged, without waiting on anything else', () => {
    const graph = changeGraph({ detail: detail(), repos: withStore(repos()), report: withSpecs(specsRead({ pr: pr({ number: 7, state: 'MERGED' }) })) });
    expect(lane(graph).nodes.map((item) => item.state)).toEqual(['done', 'done', 'done', 'done', 'done']);
  });

  it('keeps Sync\'s wait text about the code repos and related PRs only', () => {
    const graph = changeGraph({ detail: detail(), repos: withStore(repos(target('desk-api'))), report: withSpecs(specsRead({ pr: pr({ number: 7 }) })) });
    const sync = graph.end.find((item) => item.label === 'Sync')!;
    expect(sync.detail).toContain('desk-api');
    expect(sync.detail).not.toContain(SPECS_LANE);
  });

  it('falls back to the repos listing\'s pull request when the report is not read (an archived change)', () => {
    const graph = changeGraph({ detail: detail({ archived: true, actions: [] }), repos: withStore(repos(), { pr: storePr }) });
    expect(lane(graph).name).toBe(SPECS_LANE);
    expect(stateOf(graph, SPECS_LANE, 'PR').actions[0]).toMatchObject({ kind: 'url', url: storePr.url });
    const none = changeGraph({ detail: detail({ archived: true, actions: [] }), repos: withStore(repos()) });
    expect(stateOf(none, SPECS_LANE, 'PR').state).toBe('todo');
    expect(stateOf(none, SPECS_LANE, 'Commit').actions).toEqual([]);
  });

  it('keeps the code lanes\' hues when it joins, and gives itself the trunk hue', () => {
    const graph = changeGraph({ detail: detail(), repos: withStore(repos(target('desk-api'), target('desk-web'))), report: withSpecs(specsRead()) });
    const code = changeGraph({ detail: detail(), repos: repos(target('desk-api'), target('desk-web')) });
    expect(graphLaneHue(graph, 0)).toBe(SPECS_HUE);
    expect([graphLaneHue(graph, 1), graphLaneHue(graph, 2)]).toEqual([graphLaneHue(code, 0), graphLaneHue(code, 1)]);
  });
});

describe('changeGraph', () => {
  it('gives every repo the same steps, dots for what has not happened included', () => {
    const graph = changeGraph({ detail: detail(), repos: repos(target('desk-api'), target('desk-web')) });
    // Apply and Update Specs are on the trunk; the Link column holds one pill (Local | K8s) for one Link step.
    const steps = ['Commit', 'Push', 'PR', 'CI', 'Local', 'K8s', 'Merge'];
    expect(graph.lanes.map((lane) => lane.nodes.map((item) => item.label))).toEqual([steps, steps]);
    expect(REPO_STEPS).toEqual(['Commit', 'Push', 'PR', 'CI', 'Link', 'Merge']);
    expect(stateOf(graph, 'desk-web', 'Merge').state).toBe('todo');
    expect(graph.start.map((item) => item.label)).toEqual(['Propose', 'Review', 'Apply', 'Update Specs']);
    expect(applyOf(graph)).toMatchObject({ id: APPLY_NODE_ID, label: 'Apply' });
    expect(specsOf(graph)).toMatchObject({ id: SPECS_NODE_ID, label: 'Update Specs' });
    expect(graph.end.map((item) => item.label)).toEqual(['Sync', 'Archive']);
    expect(graph.empty).toBeNull();
  });

  it('says why there are no branches before repos are picked', () => {
    expect(changeGraph({ detail: detail(), repos: repos() }).empty).toMatch(/no code repos/);
  });

  it('draws a branch for the store folder itself when the change picked it as its code repo', () => {
    const graph = changeGraph({ detail: detail(), repos: repos(target('specs', { self: true, scopeId: null, scopeLabel: null })) });
    expect(graph.lanes.map((lane) => lane.name)).toEqual(['specs']);
    expect(applyOf(graph).label).toBe('Apply');
    expect(graph.empty).toBeNull();
  });

  it('aggregates the per-repo specs facts into one trunk step: stale wins and names each stale repo and why', () => {
    const specsFact = (state: 'fresh' | 'stale' | 'unknown', repo: string, cause: string) => ({ artifact: 'specs' as const, state, cause, since: null, repo });
    const next: ChangeNextSteps = {
      change: 'desk-412', readAt: '', stage: null, reposRead: true, candidates: [],
      invalidations: [
        specsFact('stale', 'desk-api', 'The code in desk-api changed after the delta specs.'),
        specsFact('fresh', 'desk-web', 'Nothing in desk-web changed after the delta specs and tasks.md were last updated.'),
      ],
    };
    const graph = changeGraph({ detail: detail(), repos: repos(target('desk-api'), target('desk-web')), next });
    const specs = specsOf(graph);
    expect(specs.state).toBe('stale');
    expect(specs.detail).toContain('desk-api');
    expect(specs.detail).not.toContain('Nothing in desk-web');
    expect(specs.actions[0]).toMatchObject({ kind: 'stage', stage: 'Update change', primary: true });
    // No lane carries a Specs step any more: it is one change-wide dot on the trunk.
    expect(graph.lanes.every((lane) => lane.nodes.every((item) => !/specs/i.test(item.label)))).toBe(true);
  });

  it('keeps Update Specs off done while a repo could not be compared, and done only when all are fresh', () => {
    const specsFact = (state: 'fresh' | 'stale' | 'unknown', repo: string, cause: string) => ({ artifact: 'specs' as const, state, cause, since: null, repo });
    const withFacts = (...invalidations: ReturnType<typeof specsFact>[]) => changeGraph({
      detail: detail(), repos: repos(target('desk-api'), target('desk-web')),
      next: { change: 'desk-412', readAt: '', stage: null, reposRead: true, candidates: [], invalidations },
    });
    const unknown = specsOf(withFacts(specsFact('unknown', 'desk-api', 'When the code in desk-api last changed could not be read.'), specsFact('fresh', 'desk-web', 'Nothing in desk-web changed.')));
    expect(unknown.state).toBe('todo');
    expect(unknown.detail).toContain('could not be read');
    expect(unknown.actions.map((item) => item.label)).not.toContain('Open the last Update change session');
    const fresh = specsOf(withFacts(specsFact('fresh', 'desk-api', 'a'), specsFact('fresh', 'desk-web', 'b')));
    expect(fresh.state).toBe('done');
    expect(fresh.detail).toBe('Nothing in desk-api, desk-web changed after the delta specs and tasks.md were last updated.');
  });

  it('keeps Update Specs done once Sync has finished, even when the specs fact is stale', () => {
    const staleSpecs = { artifact: 'specs' as const, state: 'stale' as const, cause: 'The code in desk-api changed after the delta specs: they may need Update change.', since: null, repo: 'desk-api' };
    const next: ChangeNextSteps = { change: 'desk-412', readAt: '', stage: null, reposRead: true, candidates: [], invalidations: [staleSpecs] };
    const session = (state: 'idle' | 'running') => ({ openspec: { change: 'desk-412', stage: 'Sync' }, state } as unknown as ChangeDetail['sessions'][number]);
    const synced = detail({
      actions: detail().actions.map((item) => (item.name === 'Sync' ? { ...item, lastRun: { sessionId: 'sy1', at: '2026-12-21T00:00:00Z' }, enabled: true } : item)),
      sessions: [session('idle')],
    });
    const node = specsOf(changeGraph({ detail: synced, repos: repos(target('desk-api')), next }));
    expect(node.state).toBe('done');
    expect(node.detail).not.toMatch(/Update change|changed after/i);
    expect(node.actions.map((item) => item.label)).not.toContain('Update change');
    // A Sync still running leaves the stale dot alone.
    const running = detail({ sessions: [session('running')] });
    expect(specsOf(changeGraph({ detail: running, repos: repos(target('desk-api')), next })).state).toBe('stale');
  });

  it('leaves Update change to the Update Specs dot, never on Apply', () => {
    const done = applyOf(changeGraph({ detail: detail(), repos: repos(target('a')) }));
    expect(done.actions.map((item) => item.label)).toEqual(['Open the last Apply session', 'Run Apply again']);
    const midway = applyOf(changeGraph({ detail: detail({ tasks: { done: 3, total: 9 } }), repos: repos(target('a')) }));
    expect(midway.actions[0]).toMatchObject({ label: 'Continue Apply', primary: true });
    expect(midway.actions.map((item) => item.label)).not.toContain('Update change');
    const specs = specsOf(changeGraph({ detail: detail({ tasks: { done: 3, total: 9 } }), repos: repos(target('a')) }));
    expect(specs.actions.map((item) => item.label)).toContain('Update change');
    const blocked = detail({ actions: detail().actions.map((item) => (item.name === 'Update change' ? { ...item, enabled: false } : item)) });
    expect(applyOf(changeGraph({ detail: blocked, repos: repos(target('a')) })).actions.map((item) => item.label)).not.toContain('Update change');
  });

  it('nests the code checks in Apply, each with its own state and the action that runs it', () => {
    const check = (name: string, run: CheckState['run'], overrides: Partial<CheckState> = {}): CheckState => ({ name, icon: null, run, enabled: true, waitText: null, running: null, ...overrides });
    const checks: ChecksReport = {
      change: 'desk-412', order: [], code: [], queued: [],
      checks: [
        check('Code Review', { kind: 'fresh', at: '2026-12-03T00:00:00Z', sessionId: 'c1' }),
        check('SonarQube', { kind: 'stale', at: '2026-12-03T00:00:00Z', sessionId: 'c2', changedAt: '2026-12-04T00:00:00Z', sources: ['desk-api'] }),
        check('Local env', { kind: 'never' }, { enabled: false, waitText: 'no env is set up' }),
        check('Security', { kind: 'never' }, { running: { sessionId: 'c3', state: 'needs' } }),
      ],
    };
    const apply = applyOf(changeGraph({ detail: detail(), repos: repos(target('a'), target('b')), checks }));
    expect(apply.state).toBe('current');
    expect(apply.checks.map((item) => [item.name, item.state])).toEqual([['Code Review', 'done'], ['SonarQube', 'stale'], ['Local env', 'todo'], ['Security', 'needs']]);
    expect(apply.detail).toContain('Code checks: 1 of 4 up to date.');
    expect(apply.checks[1]!.actions.map((item) => item.label)).toEqual(['Run again', 'Open last session']);
    expect(apply.checks[1]!.actions[0]).toEqual({ kind: 'check', name: 'SonarQube', label: 'Run again', scope: 'change' });
    expect(apply.checks[1]!.detail).toContain('desk-api changed after its last run');
    expect(apply.checks[2]!.actions).toEqual([]);
    expect(apply.checks[2]!.detail).toContain('Waits: no env is set up');
    expect(apply.checks[3]!.actions[0]).toMatchObject({ kind: 'check', name: 'Security', sessionId: 'c3', label: 'Answer the Security question', running: true });
    expect(nodeTip(apply)).toContain('Code checks\n✓ Code Review · up to date');
    expect(nodeTip(stateOf(changeGraph({ detail: detail(), repos: repos(target('a')) }), 'a', 'Commit'))).not.toContain('Code checks');
    // Checks belong to the change, so its one trunk Apply lists them; no other step does and no lane carries Apply.
    const many = changeGraph({ detail: detail(), repos: repos(target('a'), target('b')), checks });
    expect(applyOf(many).checks).toHaveLength(4);
    expect(stateOf(many, 'a', 'Commit').checks).toEqual([]);
    expect(applyOf(changeGraph({ detail: detail(), repos: repos(target('a')) })).checks).toEqual([]);
    expect(many.lanes.every((lane) => lane.nodes.every((item) => item.label !== 'Apply'))).toBe(true);
  });
  it('marks code checks that need attention on Apply at rest, including not run and out of date', () => {
    const check = (name: string, run: CheckState['run'], overrides: Partial<CheckState> = {}): CheckState => ({ name, icon: null, run, enabled: true, waitText: null, running: null, ...overrides });
    const checks = (...list: CheckState[]): ChecksReport => ({ change: 'desk-412', order: [], code: [], queued: [], checks: list });
    const applyWith = (report: ChecksReport) => applyOf(changeGraph({ detail: detail(), repos: repos(target('a')), checks: report }));
    const never = check('Code Review', { kind: 'never' });
    const stale = check('SonarQube', { kind: 'stale', at: '2026-12-03T00:00:00Z', sessionId: 's1', changedAt: '2026-12-04T00:00:00Z', sources: ['a'] });
    const fresh = check('Code quality', { kind: 'fresh', at: '2026-12-03T00:00:00Z', sessionId: 'q1' });

    const due = applyWith(checks(never, stale, fresh));
    // Tasks are done, but checks still due keep Apply open (current) with its badge.
    expect(due.state).toBe('current');
    expect(due.badge).toMatchObject({ text: '↻1 ○1', tone: 'warn' });
    expect(due.badge?.tip).toContain('1 out of date (SonarQube); 1 not run (Code Review)');
    expect(due.badge?.tip).toContain('SonarQube');
    expect(nodeTip(due)).toContain('\n↻ SonarQube · out of date');
    expect(applyWith(checks(fresh)).badge).toBeNull();
    expect(applyWith(checks(fresh)).state).toBe('done');
    // A check that cannot start yet is not a warning, and does not hold Apply open.
    expect(applyWith(checks(check('Local env', { kind: 'never' }, { enabled: false, waitText: 'no env' }))).badge).toBeNull();
    expect(applyWith(checks(check('Local env', { kind: 'never' }, { enabled: false, waitText: 'no env' }))).state).toBe('done');
    // Waiting for the user is shown even before the check has finished a run.
    expect(applyWith(checks(never, check('Security', { kind: 'never' }, { running: { sessionId: 'c1', state: 'needs' } }))).badge)
      .toMatchObject({ text: '!1 ○1', tone: 'warn' });
    expect(applyWith(checks(never)).badge).toMatchObject({ text: '○1', tone: 'warn' });
  });
  it('keeps running checks visibly moving on Apply', () => {
    const check: CheckState = { name: 'Code Review', icon: null, run: { kind: 'never' }, enabled: true, waitText: null, running: { sessionId: 'c1', state: 'running' } };
    const apply = applyOf(changeGraph({
      detail: detail(), repos: repos(target('a')),
      checks: { change: 'desk-412', order: [], code: [], queued: [], checks: [check] },
    }));
    expect(apply.running).toBe(true);
    expect(apply.badge).toMatchObject({ text: '●1', tone: 'accent' });
  });
  it('reads commit, push, CI, PR and merge from the repo report', () => {
    const graph = changeGraph({
      detail: detail(),
      repos: repos(target('desk-api'), target('desk-web', { changed: 4 }), target('notify')),
      report: report(
        reportRepo('desk-api', { pr: pr({ approvals: 1, requiredApprovals: 2 }), comments: { open: 2, byAuthor: [], sinceLastCommit: 0 } }),
        reportRepo('desk-web', { local: { changed: 4, unpushed: 0, behind: 0 } }),
        reportRepo('notify', { pr: pr({ number: 9, url: 'https://github.com/acme/notify/pull/9' }), failingChecks: ['test'] }),
      ),
    });
    expect(stateOf(graph, 'desk-api', 'Commit').state).toBe('done');
    expect(stateOf(graph, 'desk-api', 'Push').state).toBe('done');
    expect(stateOf(graph, 'desk-api', 'CI').state).toBe('done');
    const apiPr = stateOf(graph, 'desk-api', 'PR');
    expect(apiPr.state).toBe('current');
    expect(apiPr.badge).toMatchObject({ text: '2', tone: 'error' });
    expect(apiPr.detail).toContain('1 of 2 approvals');
    expect(stateOf(graph, 'desk-api', 'Merge').state).toBe('todo');

    const webCommit = stateOf(graph, 'desk-web', 'Commit');
    expect(webCommit.state).toBe('current');
    expect(webCommit.badge?.text).toBe('4');
    expect(stateOf(graph, 'desk-web', 'PR').actions[0]).toMatchObject({ kind: 'stage', stage: 'Open PR' });

    const notifyCi = stateOf(graph, 'notify', 'CI');
    expect(notifyCi.state).toBe('failed');
    expect(notifyCi.detail).toContain('test');
  });

  it('marks every PR blocker without opening the step, most blocking first', () => {
    const openPr = (overrides: Partial<NonNullable<ReportRepo['pr']>> = {}): NonNullable<ReportRepo['pr']> => pr({ approvals: 0, requiredApprovals: 2, ...overrides });
    const listed = (overrides: Partial<PullRequest> = {}): PullRequest => ({
      number: 88, title: 'Show bookers', url: 'https://github.com/acme/a/pull/88', state: 'OPEN', draft: false, review: null, ...overrides,
    });
    const prOf = (targetOver: Partial<TargetRepo>, reportRepo: ReportRepo | null) => stateOf(changeGraph({
      detail: detail(), repos: repos(target('a', targetOver)), report: report(...(reportRepo ? [reportRepo] : [])),
    }), 'a', 'PR');
    const comments = { open: 2, byAuthor: [], sinceLastCommit: 0 };

    const conflict = prOf({ pr: listed({ conflict: true }) }, reportRepo('a', { pr: openPr({ review: 'changes_requested', behindBy: 3 }), comments }));
    expect(conflict.badge).toMatchObject({ text: 'conflict', tone: 'error', icon: 'triangle-alert' });
    expect(conflict.detail).toContain('conflicts with its base');
    expect(conflict.detail).toContain('changes are requested');
    expect(conflict.detail).toContain('3 commits behind its base');
    expect(conflict.detail).toContain('2 open comments');

    expect(prOf({ pr: listed() }, reportRepo('a', { pr: openPr({ review: 'changes_requested' }), comments })).badge)
      .toMatchObject({ text: 'changes', tone: 'error', icon: 'circle-alert' });
    expect(prOf({ pr: listed() }, reportRepo('a', { pr: openPr({ behindBy: 3 }), comments })).badge)
      .toMatchObject({ text: '3 behind', tone: 'warn', icon: 'git-branch' });
    expect(prOf({ pr: listed() }, reportRepo('a', { pr: openPr(), comments })).badge)
      .toMatchObject({ text: '2', tone: 'error', icon: 'message-square' });
    expect(prOf({ pr: listed({ draft: true }) }, reportRepo('a', { pr: openPr({ draft: true }) })).badge)
      .toMatchObject({ text: 'draft', tone: 'accent' });
    expect(prOf({ pr: listed() }, reportRepo('a', { pr: openPr() })).badge)
      .toMatchObject({ text: '0/2', tone: 'accent' });
    // An approval with a readable "none required" reads N/N, in the neutral tone (green is only a met requirement).
    const approved = prOf({ pr: listed() }, reportRepo('a', { pr: openPr({ approvals: 2, requiredApprovals: null, requiredApprovalsKnown: true }) }));
    expect(approved.badge).toMatchObject({ text: '2/2', tone: 'accent' });
    expect(approved.badge?.tip).toContain('2 approvals on #88');
    expect(approved.badge?.tip).toContain('none required');
    // A requirement that could not be read (classic protection without admin) says the plain count, never "none required".
    const unreadable = prOf({ pr: listed() }, reportRepo('a', { pr: openPr({ approvals: 2, requiredApprovals: null, requiredApprovalsKnown: false }) }));
    expect(unreadable.badge).toMatchObject({ text: '2 approvals', tone: 'accent' });
    expect(unreadable.badge?.tip).toContain('2 approvals on #88');
    expect(unreadable.badge?.tip).toContain('could not be read');
    expect(unreadable.badge?.tip).not.toContain('none required');
    // An older report without the flag is unknown too, not "none required".
    const legacy = prOf({ pr: listed() }, reportRepo('a', { pr: openPr({ approvals: 2, requiredApprovals: null }) }));
    expect(legacy.badge).toMatchObject({ text: '2 approvals', tone: 'accent' });
    // A configured requirement that is met is green, in the same N/M shape; below it stays neutral — even when the
    // readable flag is absent, because the count itself says it was read.
    expect(prOf({ pr: listed() }, reportRepo('a', { pr: openPr({ approvals: 2, requiredApprovals: 2 }) })).badge)
      .toMatchObject({ text: '2/2', tone: 'ok' });
    expect(prOf({ pr: listed() }, reportRepo('a', { pr: openPr({ approvals: 1, requiredApprovals: 2 }) })).badge)
      .toMatchObject({ text: '1/2', tone: 'accent' });
    // Nothing approved stays blank, with a readable "none" and with an unreadable requirement alike.
    expect(prOf({ pr: listed() }, reportRepo('a', { pr: openPr({ approvals: 0, requiredApprovals: null, requiredApprovalsKnown: true }) })).badge).toBeNull();
    expect(prOf({ pr: listed() }, reportRepo('a', { pr: openPr({ approvals: 0, requiredApprovals: null, requiredApprovalsKnown: false }) })).badge).toBeNull();
    // An approved review with no count known says so, in the neutral tone rather than as a pass.
    expect(prOf({ pr: listed() }, reportRepo('a', { pr: openPr({ approvals: undefined, requiredApprovals: null, review: 'approved', requiredApprovalsKnown: true }) })).badge)
      .toMatchObject({ text: 'Approved', tone: 'accent' });
    // A conflict still wins over the approval badge.
    expect(prOf({ pr: listed({ conflict: true }) }, reportRepo('a', { pr: openPr({ approvals: 2, requiredApprovals: null, requiredApprovalsKnown: true }) })).badge)
      .toMatchObject({ text: 'conflict', tone: 'error' });
    // A pull request already known from the repo list shows its conflict even before the report arrives.
    const early = prOf({ pr: listed({ conflict: true }) }, null);
    expect(early.state).toBe('current');
    expect(early.badge?.text).toBe('conflict');
  });

  it('calls a clean, passing pull request ready to merge, and a merged one done', () => {
    const graph = changeGraph({
      detail: detail(),
      repos: repos(target('a'), target('b')),
      report: report(reportRepo('a', { pr: pr() }), reportRepo('b', { pr: pr({ state: 'MERGED' }) })),
    });
    expect(stateOf(graph, 'a', 'Merge')).toMatchObject({ state: 'current', detail: 'Ready to merge on GitHub.' });
    expect(stateOf(graph, 'b', 'Merge').state).toBe('done');
    expect(graph.end[0]!.detail).toBe('Waits for a to merge.');
  });

  it('shows a running stage as moving and a stage waiting for the user as needing them', () => {
    const graph = changeGraph({
      detail: detail({
        tasks: { done: 3, total: 9 },
        actions: [action({ name: 'Apply', running: { sessionId: 'a2', state: 'running' } }), action({ name: 'Review', running: { sessionId: 'r1', state: 'needs' } })],
        review: null,
      }),
      repos: repos(target('a')),
    });
    expect(applyOf(graph)).toMatchObject({ state: 'current', running: true });
    expect(graph.start[1]).toMatchObject({ state: 'needs', running: false });
    expect(graph.start[1]!.actions[0]).toMatchObject({ kind: 'stage', stage: 'Review', sessionId: 'r1', label: 'Answer the Review question', running: true });
  });

  it('never offers a stage that cannot start, and says what it waits for instead', () => {
    const graph = changeGraph({ detail: detail(), repos: repos(target('a')) });
    expect(graph.end[0]!.actions).toEqual([]);
    expect(graph.end[0]!.detail).toContain('Waits for a to merge');
  });

  it('links a repo to the repo of the service it calls, one line per environment', () => {
    const service = (name: string, remote = false) => ({ name, repo: null, remote, port: remote ? null : 8081, url: '', status: 'up', detail: '', canStart: false, canStop: false, startCommand: null, stopCommand: null });
    const base = { setting: '', key: 'API', value: '', unlinkValue: null, file: null, repo: null, detail: '', canToggle: true, canUnlink: true, namespace: null, configmap: null, checkedAt: null, auto: false, hasCheck: false, checkFailed: false };
    const env = {
      services: [service('desk-api'), service('desk-api-ft-127'), service('desk-web')],
      links: [
        { ...base, id: 0, type: 'file', from: 'desk-web', to: 'desk-api', status: 'linked', toRemote: false },
        { ...base, id: 1, type: 'configmap', from: 'desk-web', to: 'desk-api-ft-127', status: 'unlinked', toRemote: true },
      ],
    } as unknown as LocalEnvStatus;
    const graph = changeGraph({ detail: detail(), repos: repos(target('desk-api'), target('desk-web')), env });
    const web = graph.lanes.find((lane) => lane.name === 'desk-web')!;
    // The drawn lines split by environment: local to local, k8s to k8s, each with its own state and id.
    expect(web.links).toEqual([
      { id: 'link:desk-web>desk-api:local', from: 'desk-web', to: 'desk-api', env: 'local', ids: [0], state: 'done' },
      { id: 'link:desk-web>desk-api:k8s', from: 'desk-web', to: 'desk-api', env: 'k8s', ids: [1], state: 'todo' },
    ]);
    expect(linkId('desk-web', 'desk-api', 'local')).toBe('link:desk-web>desk-api:local');
    // Each Link half reads its own environment: the local link is done even though the cluster one is not linked.
    expect(web.linkIds).toEqual({ local: [0], k8s: [1] });
    expect(web.incomingIds).toEqual({ local: [], k8s: [] });
    expect(stateOf(graph, 'desk-web', 'Local')).toMatchObject({ state: 'done', word: 'linked', linkEnv: 'local' });
    expect(stateOf(graph, 'desk-web', 'K8s')).toMatchObject({ state: 'todo', word: 'not linked', linkEnv: 'k8s' });
    expect(nodeTip(stateOf(graph, 'desk-web', 'K8s'))).toBe('K8s link: not linked');
    // The pill paints linked green, not linked muted, unknown amber.
    expect(linkHalfTone(stateOf(graph, 'desk-web', 'Local').state)).toBe('done');
    expect(linkHalfTone(stateOf(graph, 'desk-web', 'K8s').state)).toBe('todo');
    // The repo it calls reads the incoming link on its own half: linked local, not linked cluster, naming its caller.
    const api = graph.lanes.find((lane) => lane.name === 'desk-api')!;
    expect(api.links).toEqual([]);
    expect(api.linkIds).toEqual({ local: [0], k8s: [1] });
    expect(api.incomingIds).toEqual({ local: [0], k8s: [1] });
    expect(stateOf(graph, 'desk-api', 'Local')).toMatchObject({ state: 'done', word: 'linked', linkEnv: 'local', detail: 'Linked: desk-web → desk-api.' });
    expect(stateOf(graph, 'desk-api', 'K8s')).toMatchObject({ state: 'todo', word: 'not linked', linkEnv: 'k8s', detail: 'Not linked: desk-web → desk-api-ft-127.' });
    expect(nodeTip(stateOf(graph, 'desk-api', 'Local'))).toBe('Local link: linked');
  });

  it('marks a link the app could not read as unknown, and a repo with no link of an environment as not linked', () => {
    const service = (name: string, remote = false) => ({ name, repo: null, remote, port: null, url: '', status: 'up', detail: '', canStart: false, canStop: false, startCommand: null, stopCommand: null });
    const base = { setting: '', key: 'API', value: '', unlinkValue: null, file: null, repo: null, detail: '', canToggle: true, canUnlink: true, namespace: null, configmap: null, checkedAt: null, auto: false, hasCheck: false, checkFailed: false };
    const env = {
      services: [service('desk-api'), service('desk-web')],
      links: [{ ...base, id: 0, type: 'file', from: 'desk-web', to: 'desk-api', status: 'unknown', toRemote: false }],
    } as unknown as LocalEnvStatus;
    const graph = changeGraph({ detail: detail(), repos: repos(target('desk-api'), target('desk-web')), env });
    expect(stateOf(graph, 'desk-web', 'Local')).toMatchObject({ state: 'current', word: 'unknown' });
    expect(stateOf(graph, 'desk-web', 'K8s')).toMatchObject({ state: 'todo', word: 'not linked', detail: 'No K8s link of this repo.' });
    expect(linkHalfTone(stateOf(graph, 'desk-web', 'Local').state)).toBe('current');
    expect(linkHalfTone(stateOf(graph, 'desk-web', 'K8s').state)).toBe('todo');
    expect(graph.lanes.find((lane) => lane.name === 'desk-web')!.links[0]).toMatchObject({ state: 'current' });
    // The target lane reads the same unreadable link as unknown too, and has no K8S link of its own or incoming.
    expect(stateOf(graph, 'desk-api', 'Local')).toMatchObject({ state: 'current', word: 'unknown', detail: 'Could not read every link: desk-web → desk-api.' });
    expect(stateOf(graph, 'desk-api', 'K8s')).toMatchObject({ state: 'todo', word: 'not linked', detail: 'No K8s link of this repo.' });
  });

  it('lists a lane\'s own and incoming links once each, ignoring same-repo and detected links', () => {
    const service = (name: string) => ({ name, repo: null, remote: false, port: null, url: '', status: 'up', detail: '', canStart: false, canStop: false, startCommand: null, stopCommand: null });
    const base = { setting: '', key: 'API', value: '', unlinkValue: null, file: null, repo: null, detail: '', canToggle: true, canUnlink: true, namespace: null, configmap: null, checkedAt: null, auto: false, hasCheck: false, checkFailed: false };
    const env = {
      services: [service('desk-api'), service('desk-api-db'), service('desk-web')],
      links: [
        { ...base, id: 0, type: 'file', from: 'desk-web', to: 'desk-api', status: 'linked', toRemote: false },
        { ...base, id: 2, type: 'file', from: 'desk-api', to: 'desk-api-db', status: 'linked', toRemote: false },
        { ...base, id: 3, type: 'file', from: 'desk-web', to: 'desk-api-db', status: 'unlinked', toRemote: false, auto: true },
      ],
    } as unknown as LocalEnvStatus;
    const graph = changeGraph({ detail: detail(), repos: repos(target('desk-api'), target('desk-web')), env });
    const api = graph.lanes.find((lane) => lane.name === 'desk-api')!;
    // Own outgoing first, then incoming; the detected link is only a hint and stays out; a link inside one repo is own only.
    expect(api.linkIds).toEqual({ local: [2, 0], k8s: [] });
    expect(api.incomingIds).toEqual({ local: [0], k8s: [] });
    expect(new Set(api.linkIds.local).size).toBe(api.linkIds.local.length);
    expect(stateOf(graph, 'desk-api', 'Local')).toMatchObject({
      state: 'done', word: 'linked', detail: 'Linked: desk-api → desk-api-db, desk-web → desk-api.',
    });
    expect(api.links).toEqual([]);
  });

  it('maps a pill half\'s node state to its painted tone: linked, unknown or not linked', () => {
    expect(linkHalfTone('done')).toBe('done');
    expect(linkHalfTone('current')).toBe('current');
    expect(linkHalfTone('stale')).toBe('current');
    expect(linkHalfTone('todo')).toBe('todo');
    expect(linkHalfTone('needs')).toBe('todo');
    expect(linkHalfTone('failed')).toBe('todo');
  });
});

describe('focusNode', () => {
  it('falls back to the first step still to do, so the card is never empty', () => {
    const graph = changeGraph({ detail: detail(), repos: repos(target('a')) });
    expect(focusNode(graph, null)?.id).toBe(SPECS_NODE_ID);
  });
});

describe('graphNext', () => {
  const next = (kind: string): ChangeNextSteps => ({
    change: 'desk-412', readAt: '', stage: null, reposRead: true, invalidations: [],
    candidates: [{ action: { kind } as never, label: 'Update change', reason: 'The code moved on.', score: 10 }],
  });

  it('opens the stage a top step names when it can start', () => {
    expect(graphNext(next('openspec_update_change'), detail())).toEqual({ label: 'Update change', reason: 'The code moved on.', stage: 'Update change', runsChecks: false, scope: 'change' });
  });

  it('shows a step it cannot start without offering it', () => {
    expect(graphNext(next('commit_and_push'), detail())?.stage).toBeNull();
    expect(graphNext(next('openspec_update_change'), detail({ actions: [action({ name: 'Update change', enabled: false })] }))?.stage).toBeNull();
  });
});

describe('graphNextChoices', () => {
  const candidate = (kind: string, label: string, reason: string, stage?: string): NextStepCandidate => ({
    action: (stage ? { kind, stage } : { kind }) as never, label, reason, score: 10,
  });
  const ranked = (...candidates: NextStepCandidate[]): ChangeNextSteps => ({
    change: 'desk-412', readAt: '', stage: null, reposRead: true, invalidations: [], candidates,
  });

  it('keeps the engine rank and caps the suggestions at four', () => {
    const list = ranked(
      candidate('openspec_update_change', 'Update change', 'The code moved on.'),
      candidate('openspec_apply', 'Verify the change', 'verify.md is not written yet.'),
      candidate('openspec_stage', 'Run Code Review', 'Code Review has not run yet.', 'Code Review'),
      candidate('openspec_review', 'Re-run Review', 'The specs changed after review.md.'),
      candidate('openspec_open_pr', 'Open PR', 'Nothing else is due.'),
    );
    expect(graphNextChoices(list, detail())).toEqual([
      { label: 'Update change', reason: 'The code moved on.', stage: 'Update change', runsChecks: false, scope: 'change' },
      { label: 'Verify the change', reason: 'verify.md is not written yet.', stage: 'Apply', runsChecks: false, scope: 'change' },
      { label: 'Run Code Review', reason: 'Code Review has not run yet.', stage: 'Code Review', runsChecks: false, scope: 'change' },
      { label: 'Re-run Review', reason: 'The specs changed after review.md.', stage: 'Review', runsChecks: false, scope: 'change' },
    ]);
  });

  it('keeps non-stage suggestions visible without offering a stage', () => {
    const list = ranked(
      candidate('send_prompt', 'Fix CI in api', 'CI fails on #12 in api.'),
      candidate('commit_and_push', 'Commit and push', '2 files changed and not committed.'),
    );
    expect(graphNextChoices(list, detail())).toEqual([
      { label: 'Fix CI in api', reason: 'CI fails on #12 in api.', stage: null, runsChecks: false },
      { label: 'Commit and push', reason: '2 files changed and not committed.', stage: null, runsChecks: false },
    ]);
  });
});

describe('related pull requests', () => {
  const related = (overrides: Partial<RelatedPrState>): RelatedPrState => ({
    host: 'github.com', repo: 'acme/notify', number: 212, title: 'Add the booking event', url: 'https://github.com/acme/notify/pull/212',
    state: 'OPEN', draft: false, base: 'main', approvals: 0, requiredApprovals: 1, approval: null, behindBy: 0, conflict: false, readAt: '', error: null,
    ...overrides,
  });

  it('draws each one with its state, and Sync waits for the open ones', () => {
    const graph = changeGraph({
      detail: detail(), repos: repos(target('a')),
      related: { change: 'desk-412', prs: [related({}), related({ number: 7, state: 'MERGED' }), related({ number: 9, conflict: true })] },
    });
    expect(graph.related.map((pr) => [pr.label, pr.state])).toEqual([['notify#212', 'current'], ['notify#7', 'done'], ['notify#9', 'current']]);
    expect(graph.related[0]).toMatchObject({ id: 'related:acme/notify#212', badge: { text: '0/1', tone: 'accent' } });
    expect(graph.related[0]!.detail).toContain('0 of 1 approval');
    expect(graph.related[2]!.badge?.text).toBe('conflict');
    expect(graph.end[0]!.detail).toBe('Waits for a, notify#212, notify#9 to merge.');
  });
  it('marks a related pull request that is behind its base even when its approvals are met', () => {
    const graph = changeGraph({
      detail: detail(), repos: repos(target('a')),
      related: { change: 'desk-412', prs: [related({ behindBy: 3, approvals: 2, requiredApprovals: 2 })] },
    });
    expect(graph.related[0]!.badge).toMatchObject({ text: '3 behind', tone: 'warn', icon: 'git-branch' });
    expect(graph.related[0]!.detail).toContain('3 commits behind its base');
  });
});

describe('menuStepOf', () => {
  it('gives the dots of a stage step the same ⋯ menu as that step in OpenSpec progress', () => {
    expect(menuStepOf('trunk:Review')).toBe('Propose');
    expect(menuStepOf(APPLY_NODE_ID)).toBe('Apply');
    expect(menuStepOf(SPECS_NODE_ID)).toBe('Apply');
    expect(menuStepOf('trunk:Archive')).toBe('Archive');
    expect(menuStepOf('desk-api:Push')).toBeNull();
  });
});

describe('a button whose session is already running', () => {
  const started = (name: string, overrides: Partial<StageAction> = {}) => action({ name, enabled: true, ...overrides });

  it('keeps the start button in place, marked running, with the session to open instead of none', () => {
    // One rule, both kinds: pressed while a session works it opens that session.
    expect(liveRunAction('stage', 'Apply', { sessionId: 'a9', state: 'running' }, true))
      .toEqual({ kind: 'stage', stage: 'Apply', label: 'Open the running Apply', primary: true, running: true, sessionId: 'a9', scope: 'change' });
    expect(liveRunAction('stage', 'Apply', { sessionId: 'a9', state: 'needs' }))
      .toEqual({ kind: 'stage', stage: 'Apply', label: 'Answer the Apply question', primary: false, running: true, sessionId: 'a9', scope: 'change' });
    expect(liveRunAction('check', 'Code Review', { sessionId: 'c9', state: 'running' }, true))
      .toEqual({ kind: 'check', name: 'Code Review', label: 'Open the running Code Review', primary: true, running: true, sessionId: 'c9', scope: 'change' });
    expect(liveRunAction('stage', 'Apply', null)).toBeNull();
  });

  it('offers the running Apply as the button of the node, and of its step panel, instead of nothing', () => {
    const running = detail({ actions: detail().actions.map((item) => (item.name === 'Apply' ? started('Apply', { running: { sessionId: 'a2', state: 'running' }, lastRun: { sessionId: 'a1', at: '2026-12-02T00:00:00Z' } }) : item)) });
    const apply = applyOf(changeGraph({ detail: running, repos: repos(target('a')) }));
    expect(apply.actions.map((item) => item.label)).toEqual(['Open the running Apply']);
    expect(apply.actions[0]).toMatchObject({ kind: 'stage', stage: 'Apply', running: true, sessionId: 'a2', primary: true });
    const panel = stepPanelActions(running, 'Apply', apply.actions, null);
    expect(panel[0]).toMatchObject({ label: 'Open the running Apply', running: true, tip: 'Apply is running: open its session' });
    // The same rule for a stage that is not a check: Update change is running beside a stopped Apply.
    const updating = detail({ actions: detail().actions.map((item) => (item.name === 'Update change' ? started('Update change', { running: { sessionId: 'u1', state: 'running' } }) : item)) });
    const beside = applyOf(changeGraph({ detail: updating, repos: repos(target('a')) }));
    expect(beside.actions.map((item) => item.label)).toEqual(['Open the last Apply session', 'Run Apply again']);
    // Update change's own dot (Update Specs, on the trunk) carries the running button.
    const specs = specsOf(changeGraph({ detail: updating, repos: repos(target('a')) }));
    expect(specs.actions[0]).toMatchObject({ kind: 'stage', stage: 'Update change', label: 'Open the running Update change', running: true, sessionId: 'u1' });
  });

  it('keeps a running stage\'s Next option as a button that opens that run, and a stopped one as today', () => {
    const running = detail({ actions: detail().actions.map((item) => (item.name === 'Apply' ? started('Apply', { running: { sessionId: 'a2', state: 'running' } }) : item)) });
    const list = { change: 'desk-412', readAt: '', stage: null, reposRead: true, invalidations: [],
      candidates: [{ kind: 'openspec_apply', label: 'Apply the remaining 4 tasks', reason: '', action: { kind: 'openspec_apply' } }] } as unknown as ChangeNextSteps;
    expect(graphNextChoices(list, running)).toEqual([
      { label: 'Apply the remaining 4 tasks', reason: '', stage: null, runsChecks: false, running: { sessionId: 'a2', stage: 'Apply' }, scope: 'change' },
    ]);
    expect(graphNextChoices(list, detail())).toEqual([
      { label: 'Apply the remaining 4 tasks', reason: '', stage: 'Apply', runsChecks: false, scope: 'change' },
    ]);
    // The engine's own Next carries the same: its stage is running, so the button opens it.
    expect(engineNext(detail({ ...running, next: { name: 'Apply', text: 'Continue Apply (4 left)', enabled: false, waitText: 'Apply is running' } })))
      .toMatchObject({ label: 'Continue Apply (4 left)', stage: null, running: { sessionId: 'a2', stage: 'Apply' } });
  });
});

describe('the actions that run once for the whole change', () => {
  it('marks change-wide stages and leaves per-repo steps unmarked', () => {
    for (const name of ['Propose', 'Review', 'Apply', 'Update change', 'Sync', 'Archive', 'Open PR', 'E2E Validation', 'Code review', 'Code quality']) expect(changeWideStage(name)).toBe(true);
    for (const name of ['Commit', 'Push', 'PR', 'CI', 'Link', 'Merge', '']) expect(changeWideStage(name)).toBe(false);
  });

  it('carries the mark on the actions of the change-wide dots, and not on a repo\'s own steps', () => {
    const graph = changeGraph({ detail: detail(), repos: repos(target('a')) });
    // Apply and Update Specs: every listed action is change-wide (the stage button and its session opener alike).
    for (const node of [applyOf(graph), specsOf(graph)]) {
      expect(node.actions.length).toBeGreaterThan(0);
      expect(node.actions.every((action) => action.scope === 'change'), node.label).toBe(true);
    }
    // The trunk's own steps are change-wide too.
    expect(graph.start.every((node) => node.actions.every((action) => action.scope === 'change'))).toBe(true);
    // A repo's own steps are not: only the actions there that open or start a change-wide stage are marked.
    expect(stateOf(graph, 'a', 'Commit').actions.filter((action) => action.scope === 'change').map((action) => action.label)).toEqual(['Open the last Apply session']);
    expect(stateOf(graph, 'a', 'Push').actions.every((action) => action.scope !== 'change')).toBe(true);
    expect(stateOf(graph, 'a', 'PR').actions.filter((action) => action.scope === 'change').map((action) => action.label)).toEqual(['Start Open PR']);
    expect(stateOf(graph, 'a', 'CI').actions).toEqual([]);
    expect(stateOf(graph, 'a', 'Local').actions.every((action) => action.scope !== 'change')).toBe(true);
    expect(stateOf(graph, 'a', 'K8s').actions.every((action) => action.scope !== 'change')).toBe(true);
    // The panel entry keeps the mark, so the button can show it.
    const panel = stepPanelActions(detail(), 'Apply', applyOf(graph).actions, null, [], menuStagesOf(APPLY_NODE_ID));
    expect(panel[0]).toMatchObject({ scope: 'change' });
    const specs = stepPanelActions(detail(), 'Apply', specsOf(graph).actions, null, [], menuStagesOf(SPECS_NODE_ID));
    expect(specs[0]).toMatchObject({ scope: 'change' });
  });

  it('marks the Next option when its stage is change-wide', () => {
    const list = { change: 'desk-412', readAt: '', stage: null, reposRead: true, invalidations: [],
      candidates: [{ kind: 'openspec_apply', label: 'Continue Apply (2 left)', reason: '', action: { kind: 'openspec_apply' } }] } as unknown as ChangeNextSteps;
    expect(graphNextChoices(list, detail())[0]).toMatchObject({ scope: 'change', stage: 'Apply' });
    expect(engineNext(detail({ next: { name: 'Apply', text: 'Continue Apply (2 left)', enabled: true, waitText: null } }))).toMatchObject({ scope: 'change' });
  });
});

describe('the stages a picked item lists', () => {
  it('maps each dot to the stages it is about, and none for the dots that start nothing', () => {
    expect(menuStagesOf('trunk:Propose')).toEqual(['Propose', 'Review', 'Open PR', 'Summary']);
    expect(menuStagesOf('trunk:Review')).toEqual(['Propose', 'Review', 'Open PR', 'Summary']);
    expect(menuStagesOf(SPECS_NODE_ID)).toEqual(['Update change']);
    expect(menuStagesOf('trunk:Sync')).toEqual(['Sync', 'Archive']);
    expect(menuStagesOf('trunk:Archive')).toEqual(['Sync', 'Archive']);
    expect(menuStagesOf(APPLY_NODE_ID)).toEqual(['Apply']);
    expect(menuStagesOf('aggregator:Commit')).toEqual([]);
    expect(menuStagesOf('aggregator:PR')).toEqual([]);
  });

  it('lists Local env and K8s env under neither the Apply nor the Update Specs dot', () => {
    const d = detail({ actions: [...detail().actions, action({ name: 'Local env', step: 'Apply', enabled: true }), action({ name: 'K8s env', step: 'Apply', enabled: true })] });
    const graph = changeGraph({ detail: d, repos: repos(target('a')) });
    const apply = stepPanelActions(d, 'Apply', applyOf(graph).actions, null, [], menuStagesOf(APPLY_NODE_ID));
    const specs = stepPanelActions(d, 'Apply', specsOf(graph).actions, null, [], menuStagesOf(SPECS_NODE_ID));
    for (const panel of [apply, specs]) {
      expect(panel.map((item) => item.label)).not.toContain('Start Local env');
      expect(panel.map((item) => item.label)).not.toContain('Start K8s env');
    }
    // Without the table the step group is listed whole, as before (the OpenSpec progress column's own list).
    expect(stepPanelActions(d, 'Apply', [], null).map((item) => item.label)).toEqual(['Run Apply again', 'Start Update change', 'Start Open PR', 'Start Local env', 'Start K8s env']);
  });
});

describe('stepPanelActions', () => {
  it('lists the node\'s actions and the step\'s other stages inline, bringing Next forward and repeating nothing', () => {
    const d = detail();
    const apply = applyOf(changeGraph({ detail: d, repos: repos(target('a')) }));
    const actions = stepPanelActions(d, 'Apply', apply.actions, 'Update change', [], menuStagesOf(APPLY_NODE_ID));
    expect(actions.map((item) => item.label)).toEqual(['Open the last Apply session', 'Run Apply again']);
    expect(actions.every((item) => !item.disabled)).toBe(true);
    // The Update Specs dot lists only Update change, and Next brings it forward there.
    const specs = specsOf(changeGraph({ detail: d, repos: repos(target('a')) }));
    const specsPanel = stepPanelActions(d, 'Apply', specs.actions, 'Update change', [], menuStagesOf(SPECS_NODE_ID));
    expect(specsPanel.map((item) => item.label)).toEqual(['Update change']);
    expect(specsPanel.filter((item) => item.primary).map((item) => item.label)).toEqual(['Update change']);

    // A primary the node already marks keeps the lead; the Next stage is not promoted beside it.
    const midway = detail({ tasks: { done: 3, total: 9 } });
    const continuing = applyOf(changeGraph({ detail: midway, repos: repos(target('a')) }));
    const mid = stepPanelActions(midway, 'Apply', continuing.actions, 'Update change', [], menuStagesOf(APPLY_NODE_ID));
    expect(mid.filter((item) => item.primary).map((item) => item.label)).toEqual(['Continue Apply']);
  });

  it('does not offer a stage twice when the node\'s own action already covers it', () => {
    const running = detail({ actions: detail().actions.map((item) => (item.name === 'Review' ? { ...item, running: { sessionId: 'r1', state: 'running' as const } } : item)) });
    const review = changeGraph({ detail: running, repos: repos(target('a')) }).start[1]!;
    expect(review.actions.map((item) => item.label)).toEqual(['Open the running Review']);
    const actions = stepPanelActions(running, 'Propose', review.actions, null);
    expect(actions[0]!.label).toBe('Open the running Review');
    expect(actions[0]).toMatchObject({ running: true, action: { kind: 'stage', stage: 'Review', sessionId: 'r1', running: true } });
    expect(actions.filter((item) => /Review/.test(item.label))).toHaveLength(1);
    expect(actions.map((item) => item.label)).toContain('Run Propose again');
  });

  it('lists Archive\'s Sync, Archive and Quick archive with the sentence saying what each waits for', () => {
    const d = detail();
    const archive = changeGraph({ detail: d, repos: repos(target('a')) }).end[1]!;
    const waiting = stepPanelActions(d, 'Archive', archive.actions, null);
    expect(waiting.map((item) => [item.label, item.disabled, item.reason])).toEqual([
      ['Sync', true, 'every pull request must be merged'],
      ['Archive', true, 'not available yet'],
      ['Quick archive', true, 'not available yet'],
    ]);

    // Ready: Archive leads, Quick archive is a second button, Sync stays listed with its reason.
    const ready = detail({ actions: detail().actions.map((item) => (item.name === 'Archive' ? { ...item, enabled: true } : item)) });
    const archiveNode = changeGraph({ detail: ready, repos: repos(target('a')) }).end[1]!;
    expect(archiveNode.actions).toMatchObject([{ kind: 'stage', stage: 'Archive', label: 'Start Archive', primary: true }]);
    const inline = stepPanelActions(ready, 'Archive', archiveNode.actions, 'Archive');
    expect(inline.filter((item) => !item.disabled).map((item) => item.label)).toEqual(['Start Archive', 'Quick archive']);
    expect(inline.filter((item) => item.disabled).map((item) => item.label)).toEqual(['Sync']);
    expect(inline.filter((item) => item.primary).map((item) => item.label)).toEqual(['Start Archive']);
    expect(inline.find((item) => item.action.kind === 'quickArchive')?.action).toEqual({ kind: 'quickArchive' });
    // Quick archive belongs to the Archive step only.
    expect(stepPanelActions(ready, 'Apply', [], null).some((item) => item.action.kind === 'quickArchive')).toBe(false);
  });

  it('offers no stage actions once the change is archived', () => {
    expect(stepPanelActions(detail({ archived: true }), 'Archive', [], null)).toEqual([]);
  });
});

describe('engineNext', () => {
  it('falls back to the engine\'s Next, running the due checks as one', () => {
    expect(engineNext(detail({ next: { name: 'Code review', text: 'Run the code checks', enabled: true, waitText: null, checks: ['Code Review'] } })))
      .toEqual({ label: 'Run the code checks', reason: '', stage: null, runsChecks: true, scope: 'change' });
    expect(engineNext(detail({ next: { name: 'Sync', text: 'Sync the specs', enabled: false, waitText: 'every PR must merge' } })))
      .toEqual({ label: 'Sync the specs', reason: 'every PR must merge', stage: null, runsChecks: false, scope: 'change' });
  });
});

describe('the picked step per slot', () => {
  it('opens one item per slot, replaces it with another of the same slot, and closes it on the same one again', () => {
    // Lane A's CI, then lane B's PR: both stay open, each in its own slot.
    const one = togglePick({}, 'aggregator', 'aggregator:CI');
    const two = togglePick(one, 'planning-ui', 'planning-ui:PR');
    expect(two).toEqual({ aggregator: 'aggregator:CI', 'planning-ui': 'planning-ui:PR' });
    // Another step of lane A replaces lane A's detail; lane B is untouched.
    const three = togglePick(two, 'aggregator', 'aggregator:Commit');
    expect(three).toEqual({ aggregator: 'aggregator:Commit', 'planning-ui': 'planning-ui:PR' });
    // Picking the same step again closes only that slot.
    expect(togglePick(three, 'aggregator', 'aggregator:Commit')).toEqual({ 'planning-ui': 'planning-ui:PR' });
    // A trunk item has its own slot and never closes a lane's.
    expect(togglePick(two, 'trunk', 'trunk:Propose')).toEqual({ aggregator: 'aggregator:CI', 'planning-ui': 'planning-ui:PR', trunk: 'trunk:Propose' });
    // The input map is left alone (plain data, replaced not mutated).
    expect(one).toEqual({ aggregator: 'aggregator:CI' });
  });
});

describe('state words: only what is working says "in progress"', () => {
  it('says a lane\'s commit and push with changed or unpushed work are not finished, the badge says what is true', () => {
    const graph = changeGraph({
      detail: detail(), repos: repos(target('a')),
      report: report(reportRepo('a', { local: { changed: 3, unpushed: 1, behind: 0 } })),
    });
    const commit = stateOf(graph, 'a', 'Commit');
    const push = stateOf(graph, 'a', 'Push');
    expect(commit).toMatchObject({ state: 'current', running: false });
    expect(push).toMatchObject({ state: 'current', running: false });
    expect(nodeTip(commit)).toBe(`Commit: ${CURRENT_IDLE_WORD} · 3 uncommitted files`);
    expect(nodeTip(push)).toBe(`Push: ${CURRENT_IDLE_WORD} · 1 commit not pushed`);
    expect(nodeTip(commit)).not.toContain('in progress');
    expect(nodeTip(push)).not.toContain('in progress');
  });

  it('keeps "in progress" for a stage whose session is actually working, and for CI checks still running', () => {
    const live = detail({ actions: detail().actions.map((item) => (item.name === 'Apply' ? { ...item, running: { sessionId: 's1', state: 'running' } } : item)) });
    const working = applyOf(changeGraph({ detail: live, repos: repos(target('a')) }));
    expect(working).toMatchObject({ state: 'current', running: true });
    expect(nodeTip(working)).toMatch(/^Apply: in progress/);
    const ci = stateOf(changeGraph({
      detail: detail(), repos: repos(target('a')),
      report: report(reportRepo('a', { pr: pr(), pendingChecks: 2 })),
    }), 'a', 'CI');
    expect(ci).toMatchObject({ state: 'current', running: true });
    expect(nodeTip(ci)).toMatch(/^CI: in progress/);
    // The word itself: current + running is in progress, current + idle is not, a dot's own word wins.
    expect(stateWord('current', true)).toBe(STATE_WORD.current);
    expect(stateWord('current', true)).toBe('in progress');
    expect(stateWord('current', false)).toBe(CURRENT_IDLE_WORD);
    expect(stateWord('current', false, 'open')).toBe('open');
    expect(stateWord('needs', false)).toBe('waits for you');
    expect(stateWord('done', false)).toBe('done');
  });

  it('says an open pull request, a ready merge and a related open PR by their own words, never "in progress"', () => {
    const related = (overrides: Partial<RelatedPrState>): RelatedPrState => ({
      host: 'github.com', repo: 'acme/notify', number: 212, title: 'Add the booking event', url: 'https://github.com/acme/notify/pull/212',
      state: 'OPEN', draft: false, base: 'main', approvals: 0, requiredApprovals: 1, approval: null, behindBy: 0, conflict: false, readAt: '', error: null,
      ...overrides,
    });
    const graph = changeGraph({
      detail: detail(), repos: repos(target('a', { pr: { number: 88, title: 'Show bookers', url: 'https://github.com/acme/a/pull/88', state: 'OPEN', draft: false, review: null, conflict: true } })),
      report: report(reportRepo('a', { pr: pr() })),
      related: { change: 'desk-412', prs: [related({})] },
    });
    const open = stateOf(graph, 'a', 'PR');
    expect(open).toMatchObject({ state: 'current', running: false, word: 'open' });
    expect(nodeTip(open)).toMatch(/^PR: open · /);
    expect(nodeTip(open)).not.toContain('in progress');
    const rel = graph.related[0]!;
    expect(rel).toMatchObject({ state: 'current', word: 'open' });
    expect(stateWord(rel.state, false, rel.word)).toBe('open');
    const ready = stateOf(changeGraph({
      detail: detail(), repos: repos(target('a')),
      report: report(reportRepo('a', { pr: pr() })),
    }), 'a', 'Merge');
    expect(ready).toMatchObject({ state: 'current', running: false, word: 'ready' });
    expect(nodeTip(ready)).toBe('Merge: ready');
  });
});


describe('panelDetailText', () => {
  const base = { id: 'a:Commit', label: 'Commit', state: 'current' as const, body: 'plain' as const, text: '3 files changed and not committed.', reviewGate: null, reviewOverride: false };

  it('keeps only the prose that adds a fact the graph, badge or buttons do not already show', () => {
    expect(panelDetailText(base)).toBe('');
    expect(panelDetailText({ ...base, label: 'Commit', text: 'The repo could not be read.' })).toBe('The repo could not be read.');
    expect(panelDetailText({ ...base, id: 'a:Push', label: 'Push', text: '2 commits not pushed yet. The branch is 1 commit behind its remote.' }))
      .toBe('The branch is 1 commit behind its remote.');
    expect(panelDetailText({ ...base, id: 'a:Push', label: 'Push', text: '2 commits not pushed yet.' })).toBe('');
    expect(panelDetailText({ ...base, id: 'a:CI', label: 'CI', state: 'failed', text: 'Failing: test, lint.' })).toBe('Failing: test, lint.');
    expect(panelDetailText({ ...base, id: 'a:CI', label: 'CI', state: 'done', text: 'Every check passes.' })).toBe('');
    expect(panelDetailText({ ...base, id: 'a:PR', label: 'PR', state: 'current', text: '#21: conflicts with its base.' })).toBe('#21: conflicts with its base.');
    expect(panelDetailText({ ...base, id: 'a:PR', label: 'PR', state: 'done', text: '#21 has what it needs to merge.' })).toBe('');
    expect(panelDetailText({ ...base, id: 'a:Merge', label: 'Merge', text: 'Ready to merge on GitHub.' })).toBe('');
  });

  it('drops a repo lane pick summary, the Apply prose and the Related PRs prose', () => {
    expect(panelDetailText({ ...base, id: 'repo:a', label: 'Repo', body: 'repo', text: 'Next on this branch: Commit.' })).toBe('');
    expect(panelDetailText({ ...base, id: 'trunk:Apply', label: 'Apply', body: 'apply', text: '3 of 7 tasks done.' })).toBe('');
    expect(panelDetailText({ ...base, id: 'related:acme/x#2', label: 'Related PR', body: 'related', text: 'Open, waiting to merge.' })).toBe('');
  });

  it('keeps the review verdict and link meaning, stripping the gate and override already shown beside their controls', () => {
    expect(panelDetailText({ ...base, id: 'trunk:Review', label: 'Review', state: 'done', body: 'review', text: 'review.md passes (APPROVE), so Apply may start.' }))
      .toBe('review.md passes (APPROVE), so Apply may start.');
    expect(panelDetailText({ ...base, id: 'trunk:Review', label: 'Review', state: 'failed', body: 'review', text: 'review.md does not pass yet (REVISE). review.md verdict is REVISE.', reviewGate: 'review.md verdict is REVISE' }))
      .toBe('review.md does not pass yet (REVISE).');
    expect(panelDetailText({ ...base, id: 'trunk:Review', label: 'Review', state: 'failed', body: 'review', text: 'review.md does not pass yet (REVISE). You chose Apply anyway for this change.', reviewOverride: true }))
      .toBe('review.md does not pass yet (REVISE).');
    expect(panelDetailText({ ...base, id: 'link:a>b:local', label: 'Local link', body: 'env', state: 'done', text: 'Calls the local service on this computer.' }))
      .toBe('Calls the local service on this computer.');
  });

  it('keeps waits for Sync and the archived date, strips waits already listed beside the buttons', () => {
    expect(panelDetailText({ ...base, id: 'trunk:Sync', label: 'Sync', state: 'todo', body: 'plain', text: 'Waits for a, b to merge.' })).toBe('Waits for a, b to merge.');
    expect(panelDetailText({ ...base, id: 'trunk:Sync', label: 'Sync', state: 'done', body: 'plain', text: 'The delta specs were merged into openspec/specs/.' })).toBe('');
    expect(panelDetailText({ ...base, id: 'trunk:Archive', label: 'Archive', state: 'todo', body: 'plain', text: 'Moves the change to openspec/changes/archive/. Waits until Verify is complete.' })).toBe('');
    expect(panelDetailText({ ...base, id: 'trunk:Archive', label: 'Archive', state: 'done', body: 'plain', text: 'Archived on 2026-12-21.' })).toBe('Archived on 2026-12-21.');
    expect(panelDetailText({ ...base, id: 'trunk:Propose', label: 'Propose', state: 'todo', body: 'propose', text: 'Nothing is written yet. Waits: no CLI.' })).toBe('Nothing is written yet.');
    expect(panelDetailText({ ...base, id: 'trunk:Propose', label: 'Propose', state: 'done', body: 'propose', text: 'Written: proposal, design, specs.' })).toBe('Written: proposal, design, specs.');
    expect(panelDetailText({ ...base, id: 'trunk:Propose', label: 'Propose', state: 'current', body: 'propose', text: 'Propose is writing the proposal.' })).toBe('');
  });
});
