import type {
  ChangeDetail,
  ChangeNextSteps,
  ChangeReport,
  ChangeRepos,
  CheckState,
  ChecksReport,
  Invalidation,
  LocalEnvLink,
  LocalEnvStatus,
  NextAction,
  OpenSpecStep,
  RelatedPrs,
  RelatedPrState,
  ReportRepo,
  StageAction,
  TargetRepo,
} from '@howlness/protocol';
import { MAX_NEXT_STEPS, OPENSPEC_STAGE_ACTIONS } from '@howlness/protocol';
import type { IconName } from '../icons';
import { groupEnv, repoOfService, sameRepo } from './repoGroups';
import { menuActions } from './steps';
import { stageActionLabel } from './stageStyle';

/**
 * The change graph: a change drawn as a git graph. The change's own steps (Propose, Review) are the trunk; after them
 * it forks into one branch per code repo, every branch with the same steps, and the branches merge back into Sync and
 * Archive. Pure: the panel gathers the change detail, its repos, the repos' report, the next-steps facts and the env,
 * and this decides what every dot says and offers.
 *
 * A step that has not happened yet is still a dot (`todo`), so every branch reads the same way. What a dot offers are
 * the actions that can run now; one that waits says what it waits for instead of showing a disabled button.
 */

export const REPO_STEPS = ['Commit', 'Push', 'PR', 'CI', 'Link', 'Merge'] as const;
export type RepoStep = (typeof REPO_STEPS)[number];
/** The specs lane's steps: a code lane's without Link (it has no services to link, and no environments). */
export const SPECS_STEPS = REPO_STEPS.filter((step) => step !== 'Link');
/**
 * The specs lane's name. It holds no ':' (a node id is `<lane>:<step>`) and no valid repo name has parentheses, so it
 * never meets a code repo of the change.
 */
export const SPECS_LANE = '(specs)';
export const SPECS_LANE_LABEL = 'Specs';
/** The change-wide Apply step: one trunk dot for every code repo (tasks and code checks are the change's own). */
export const APPLY_NODE_ID = 'trunk:Apply';
/** The change-wide Update Specs step: it compares every repo's code with the change's specs, so it sits on the trunk. */
export const SPECS_NODE_ID = 'trunk:Update Specs';
export const SPECS_NODE_LABEL = 'Update Specs';

/**
 * - `done`: finished and nothing outdates it;
 * - `current`: where the branch is now (work in progress, or waiting on others);
 * - `stale`: done once, and may be out of date since;
 * - `failed`: CI fails, the review says revise, the PR was closed;
 * - `needs`: a session of this step waits for the user;
 * - `todo`: not reached yet.
 */
export type GraphState = 'done' | 'current' | 'stale' | 'failed' | 'needs' | 'todo';

export type GraphTone = 'warn' | 'error' | 'accent' | 'ok';

export interface GraphBadge {
  /** The short at-rest mark: a count, a glyph count (`○1`), or a word/number for a blocker. */
  text: string;
  tone: GraphTone;
  tip: string;
  /** A shared semantic icon for a count or state whose meaning is not in the text. */
  icon?: IconName;
}

/**
 * One action of a node or of the step panel. A `stage` or `check` action with `running` is the button whose session is
 * already working (or waits for the user): it keeps the place of the start button, shows the running sheen, and
 * pressing it opens `sessionId` instead of starting a second session.
 */
export type GraphAction =
  | { kind: 'stage'; stage: string; label: string; primary?: boolean; running?: boolean; sessionId?: string; scope?: 'change' }
  | { kind: 'session'; sessionId: string; label: string; primary?: boolean; scope?: 'change' }
  | { kind: 'url'; url: string; label: string; primary?: boolean; scope?: 'change' }
  /** Runs a code check (as the Checks strip does): a session of its own, apart from the one that wrote the code. */
  | { kind: 'check'; name: string; label: string; primary?: boolean; running?: boolean; sessionId?: string; scope?: 'change' };

/** One code check nested in Apply: it is shown when the Apply dot is hovered or picked, not as a dot of its own. */
export interface GraphCheck {
  name: string;
  state: GraphState;
  running: boolean;
  /** Whether the check can start now (`CheckState.enabled`). A check that cannot run yet is not a warning. */
  enabled: boolean;
  detail: string;
  actions: GraphAction[];
}

export interface GraphNode {
  /** `trunk:Propose`, or `<repo name>:<step>`. */
  id: string;
  label: string;
  state: GraphState;
  /** A session of this step is working right now: the only dots that move. */
  running: boolean;
  /** One compact at-rest status mark above the dot (a count, a check glyph count, or what blocks the step). */
  badge: GraphBadge | null;
  /** One or two plain sentences: why the dot is in this state, or what it waits for. */
  detail: string;
  actions: GraphAction[];
  /** The code checks nested in this step (Apply only), in the order they run. */
  checks: GraphCheck[];
  /** The environment of a Link half (the Link column's pill shows Local | K8s): each half carries its own state and line. */
  linkEnv?: LinkEnv;
  /** The state word when the generic one does not fit (a Link dot reads linked / not linked / unknown). */
  word?: string;
}

/** The environment a link writes: the app's Local env (a file on this computer) or the K8s env (a cluster ConfigMap). */
export type LinkEnv = 'local' | 'k8s';
/** Local first, K8s second: the order the pill's two halves read in. */
export const LINK_ENV_ORDER: readonly LinkEnv[] = ['local', 'k8s'];
export const LINK_ENV_LABEL: Record<LinkEnv, string> = { local: 'Local', k8s: 'K8s' };

/** Which environment a link belongs to: a cluster setting (or a remote feature service) is K8s, everything else local. */
export const linkEnv = (link: Pick<LocalEnvLink, 'type' | 'toRemote'>): LinkEnv => (link.type === 'configmap' || link.toRemote ? 'k8s' : 'local');

/** The word a Link half's state reads as (linked / not linked / unknown) in tooltips and the step panel. */
export const LINK_WORD: Record<GraphState, string> = {
  done: 'linked', current: 'unknown', stale: 'unknown', failed: 'not linked', needs: 'not linked', todo: 'not linked',
};
export const linkStateWord = (state: GraphState): string => LINK_WORD[state];

/**
 * The state class a pill half paints: linked (done) fills green, unknown/unreadable (current) amber, and everything else
 * (not linked, or no link declared for the environment) the muted not-linked fill.
 */
export const linkHalfTone = (state: GraphState): 'done' | 'current' | 'todo' =>
  state === 'done' ? 'done' : state === 'current' || state === 'stale' ? 'current' : 'todo';

/** One line drawn between two branches: the links that reach one lane's environment from another lane. */
export interface GraphLink {
  /** `link:<from>><to>:<env>`: the line's own pick id. */
  id: string;
  from: string;
  to: string;
  env: LinkEnv;
  /** The env links (by id) that stand for this line. */
  ids: Array<LocalEnvStatus['links'][number]['id']>;
  /** done when every link of it is linked, current when one could not be read, todo when one is not linked. */
  state: GraphState;
}

export interface GraphLane {
  /** The repo's name, as the change's repos give it; `SPECS_LANE` for the specs lane. */
  name: string;
  /**
   * `specs` is the OpenSpec store's own lane: the pull request that carries the change's spec files. It is always the
   * first lane, has no Link dots, and is never an environment target. `code` lanes are the change's code repos.
   */
  kind: 'code' | 'specs';
  /** A code lane that is the store itself (a plain OpenSpec root inside a code repo): it carries the specs' commit and pull request too. */
  holdsSpecs: boolean;
  nodes: GraphNode[];
  /** The drawn links to other lanes, one per target lane and environment (local ↔ local, k8s ↔ k8s). */
  links: GraphLink[];
  /** Per environment, the env links (by id) the lane's Link dot covers: its own outgoing links plus incoming ones, once each. */
  linkIds: Record<LinkEnv, Array<LocalEnvStatus['links'][number]['id']>>;
  /** Per environment, the incoming links (by id) that point at this repo's services from another repo or service. */
  incomingIds: Record<LinkEnv, Array<LocalEnvStatus['links'][number]['id']>>;
}

/**
 * A pull request this change depends on (Related PRs), drawn as a thin lane under the branches with one dot: Sync
 * waits for it as it waits for the branches.
 */
export interface GraphRelated {
  /** `related:<owner/name>#<number>`. */
  id: string;
  label: string;
  state: GraphState;
  badge: GraphNode['badge'];
  /** The state word when the generic one does not fit (an open pull request reads 'open', not 'in progress'). */
  word?: string;
  detail: string;
  url: string;
}

export interface ChangeGraph {
  start: GraphNode[];
  lanes: GraphLane[];
  related: GraphRelated[];
  end: GraphNode[];
  /** Why there are no branches yet, when there are none. */
  empty: string | null;
}

export interface GraphInput {
  detail: ChangeDetail;
  repos?: ChangeRepos | null;
  report?: ChangeReport | null;
  next?: ChangeNextSteps | null;
  env?: LocalEnvStatus | null;
  /** Which code checks are up to date: nested in Apply. */
  checks?: ChecksReport | null;
  related?: RelatedPrs | null;
}

/**
 * The stages that run once for the whole change rather than per repo: the change's own steps (Propose, Review), the
 * ones that act on every code repo (Apply, Update change, the code checks), and the change-level ends (Sync, Archive).
 * A stage of this set is one session however many lanes show it, and its actions are marked as change-wide.
 */
const CHANGE_WIDE_STAGES = new Set(['propose', 'review', 'apply', 'update change', 'open pr', 'sync', 'archive', 'summary', 'local env', 'feature env', 'e2e validation', 'code review', 'code quality']);

/** Whether one run of this stage covers every code repo of the change (not just the repo whose lane shows it). */
export function changeWideStage(name: string | null | undefined): boolean {
  return !!name && CHANGE_WIDE_STAGES.has(name.trim().toLowerCase());
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const sameName = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && (a === b || sameRepo(a, b));

const actionOf = (detail: ChangeDetail, name: string): StageAction | null => detail.actions.find((action) => action.name === name) ?? null;

function node(id: string, label: string, state: GraphState, detail: string, actions: GraphAction[] = [], extra: Partial<GraphNode> = {}): GraphNode {
  return { id, label, state, running: false, badge: null, detail, actions, checks: [], ...extra };
}

/** What a button says while a session of the stage (or check) it starts is working or waits for the user. */
const liveLabel = (name: string, state: 'running' | 'needs'): string =>
  state === 'needs' ? `Answer the ${stageActionLabel(name)} question` : `Open the running ${stageActionLabel(name)}`;

/**
 * The one rule for a control that starts a session — a stage or a code check: while a session of it is working (or
 * waits for the user) the button stays, labelled for that state, marked `running` and carrying the session to open,
 * so a control that starts a session never quietly disappears while that session runs. Null when nothing runs.
 */
export function liveRunAction(
  kind: 'stage' | 'check',
  name: string,
  running: { sessionId: string; state: 'running' | 'needs' } | null | undefined,
  primary = false,
): GraphAction | null {
  if (!running) return null;
  const label = liveLabel(name, running.state);
  return kind === 'stage'
    ? { kind: 'stage', stage: name, label, primary, running: true, sessionId: running.sessionId, ...(changeWideStage(name) ? { scope: 'change' as const } : {}) }
    : { kind: 'check', name, label, primary, running: true, sessionId: running.sessionId, scope: 'change' as const };
}

/**
 * The stage's start button: the action that starts the stage when it can start now, the running one when a session of
 * it already works (or waits for the user), and nothing when it cannot start (its wait text then goes into the dot).
 */
function stageAction(stage: StageAction | null, label: string, primary = false): GraphAction[] {
  if (!stage) return [];
  if (stage.running) return [liveRunAction('stage', stage.name, stage.running, primary)!];
  return stage.enabled ? [{ kind: 'stage', stage: stage.name, label, primary, ...(changeWideStage(stage.name) ? { scope: 'change' as const } : {}) }] : [];
}

/** Open the last session of a stage (the session working now is the button `stageAction` keeps showing). */
function sessionAction(stage: StageAction | null, primary = false): GraphAction[] {
  if (stage?.running) return [];
  if (stage?.lastRun) return [{ kind: 'session', sessionId: stage.lastRun.sessionId, label: `Open the last ${stage.name} session`, primary, ...(changeWideStage(stage.name) ? { scope: 'change' as const } : {}) }];
  return [];
}

/** The state a stage's own session gives a dot: needs the user, or working. */
function liveState(stage: StageAction | null): { state: GraphState; running: boolean } | null {
  if (!stage?.running) return null;
  return stage.running.state === 'needs' ? { state: 'needs', running: false } : { state: 'current', running: true };
}

/** What a stage that cannot start waits for, as a sentence ("waits until Verify is complete" already says "waits"). */
function waits(stage: StageAction | null, fallback: string): string {
  const text = stage && !stage.enabled ? stage.waitText : null;
  if (!text) return fallback ? ` ${fallback}` : '';
  return /^waits?\b/i.test(text) ? ` ${text[0]!.toUpperCase()}${text.slice(1)}.` : ` Waits: ${text}.`;
}

function proposeNode(detail: ChangeDetail): GraphNode {
  const stage = actionOf(detail, 'Propose');
  const live = liveState(stage);
  const written = detail.artifacts.some((artifact) => artifact.id === 'proposal' && artifact.present);
  const past = detail.step !== 'Propose' || detail.archived;
  if (live) return node('trunk:Propose', 'Propose', live.state, 'Propose is writing the proposal, design and delta specs.', stageAction(stage, 'Start Propose', true), { running: live.running });
  if (past || written) {
    const files = detail.artifacts.filter((artifact) => artifact.present && artifact.id !== 'review' && artifact.id !== 'verify').map((artifact) => artifact.id);
    return node('trunk:Propose', 'Propose', 'done', `Written: ${files.join(', ') || 'the proposal'}.`, [...sessionAction(stage), ...stageAction(stage, 'Run Propose again')]);
  }
  return node('trunk:Propose', 'Propose', 'todo', `Nothing is written yet.${waits(stage, '')}`, stageAction(stage, 'Start Propose', true));
}

function reviewNode(detail: ChangeDetail, facts: Invalidation[]): GraphNode {
  const stage = actionOf(detail, 'Review');
  const live = liveState(stage);
  if (live) return node('trunk:Review', 'Review', live.state, 'Review is reading the proposal and specs.', stageAction(stage, 'Start Review', true), { running: live.running });
  const review = detail.review;
  if (!review) {
    if (!stage) return node('trunk:Review', 'Review', detail.step === 'Propose' ? 'todo' : 'done', 'This workflow has no review step.');
    return node('trunk:Review', 'Review', 'todo', `review.md is not written yet.${waits(stage, '')}`, stageAction(stage, 'Start Review', true));
  }
  // The dot's state already says pass or revise: the verdict is in its detail, not a badge beside it.
  const verdict = review.verdict ?? 'no verdict';
  const stale = facts.find((fact) => fact.artifact === 'review' && fact.state === 'stale');
  if (!review.passed) {
    const why = detail.reviewOverride ? ' You chose Apply anyway for this change.' : detail.reviewGate ? ` ${detail.reviewGate}.` : '';
    return node('trunk:Review', 'Review', 'failed', `review.md does not pass yet (${verdict}).${why}`, [...sessionAction(stage, true), ...stageAction(stage, 'Run Review again')]);
  }
  if (stale) return node('trunk:Review', 'Review', 'stale', stale.cause, [...stageAction(stage, 'Run Review again', true), ...sessionAction(stage)]);
  return node('trunk:Review', 'Review', 'done', `review.md passes (${verdict}), so Apply may start.`, [...sessionAction(stage), ...stageAction(stage, 'Run Review again')]);
}

function endNodes(detail: ChangeDetail, lanes: GraphLane[], related: GraphRelated[]): GraphNode[] {
  const sync = actionOf(detail, 'Sync');
  const archive = actionOf(detail, 'Archive');
  const unmerged = [
    ...lanes.filter((lane) => lane.kind === 'code' && lane.nodes.find((item) => item.label === 'Merge')?.state !== 'done').map((lane) => lane.name),
    ...related.filter((item) => item.state !== 'done' && item.state !== 'failed').map((item) => item.label),
  ];
  const syncLive = liveState(sync);
  const syncNode = syncLive
    ? node('trunk:Sync', 'Sync', syncLive.state, 'Sync is merging the delta specs into openspec/specs/.', stageAction(sync, 'Start Sync', true), { running: syncLive.running })
    : sync?.lastRun || detail.archived
      ? node('trunk:Sync', 'Sync', 'done', 'The delta specs were merged into openspec/specs/.', sessionAction(sync))
      : node('trunk:Sync', 'Sync', 'todo',
        unmerged.length ? `Waits for ${unmerged.join(', ')} to merge.` : `Merges the delta specs into openspec/specs/.${waits(sync, '')}`,
        stageAction(sync, 'Start Sync', true));
  const archiveLive = liveState(archive);
  const archiveNode = detail.archived
    ? node('trunk:Archive', 'Archive', 'done', `Archived${detail.archivedOn ? ` on ${detail.archivedOn}` : ''}.`)
    : archiveLive
      ? node('trunk:Archive', 'Archive', archiveLive.state, 'Archive is moving the change to openspec/changes/archive/.', stageAction(archive, 'Start Archive', true), { running: archiveLive.running })
      : node('trunk:Archive', 'Archive', 'todo', `Moves the change to openspec/changes/archive/.${waits(archive, ' Waits for Sync.')}`, stageAction(archive, 'Start Archive', true));
  return [syncNode, archiveNode];
}

/** How a check's state is said in words, in the Apply dot's tooltip and the step panel. */
export const CHECK_WORD: Record<GraphState, string> = {
  done: 'up to date', stale: 'out of date', todo: 'not run', current: 'running', needs: 'waits for you', failed: 'failed',
};

/** The mark before a check's name: the Checks strip's own (✓ fresh, ↻ stale, ○ never run), plus the two live ones. */
export const CHECK_MARK: Record<GraphState, string> = { done: '✓', stale: '↻', todo: '○', current: '●', needs: '!', failed: '✗' };

function checkOf(check: CheckState): GraphCheck {
  const run = check.run;
  if (check.running) {
    const needs = check.running.state === 'needs';
    return {
      name: check.name, state: needs ? 'needs' : 'current', running: !needs, enabled: check.enabled,
      detail: needs ? 'Its session waits for you.' : 'A session is working on it.',
      actions: [liveRunAction('check', check.name, check.running, true)!],
    };
  }
  const state: GraphState = run.kind === 'fresh' ? 'done' : run.kind === 'stale' ? 'stale' : 'todo';
  const detail = run.kind === 'fresh'
    ? 'Nothing outside openspec/ changed since its last run.'
    : run.kind === 'stale'
      ? `${run.sources.length ? run.sources.join(', ') : 'The code'} changed after its last run.`
      : 'Never run for this change.';
  const wait = !check.enabled && check.waitText ? ` Waits: ${check.waitText}.` : '';
  const actions: GraphAction[] = [
    ...(check.enabled ? [{ kind: 'check' as const, name: check.name, label: run.kind === 'never' ? 'Run' : 'Run again', scope: 'change' as const }] : []),
    ...(run.kind !== 'never' ? [{ kind: 'session' as const, sessionId: run.sessionId, label: 'Open last session', scope: 'change' as const }] : []),
  ];
  return { name: check.name, state, running: false, enabled: check.enabled, detail: `${detail}${wait}`, actions };
}

/** Every group of code checks that needs attention: one at-rest mark on Apply, with the full list in its tooltip. */
function checkBadge(checks: GraphCheck[]): GraphBadge | null {
  const flagged = checks.filter((check) => check.state === 'failed' || check.state === 'stale' || check.state === 'needs'
    || check.running || (check.enabled && check.state === 'todo'));
  const groups = (['failed', 'needs', 'stale', 'todo', 'current'] as const)
    .map((state) => ({ state, checks: flagged.filter((check) => check.state === state) }))
    .filter((group) => group.checks.length > 0);
  if (!groups.length) return null;
  const words: Record<(typeof groups)[number]['state'], string> = {
    failed: 'failed', needs: 'waiting for you', stale: 'out of date', todo: 'not run', current: 'running',
  };
  const worst = groups[0]!.state;
  return {
    text: groups.map((group) => `${CHECK_MARK[group.state]}${group.checks.length}`).join(' '),
    tone: worst === 'failed' ? 'error' : worst === 'current' ? 'accent' : 'warn',
    tip: `Code checks: ${groups.map((group) => `${group.checks.length} ${words[group.state]} (${group.checks.map((check) => check.name).join(', ')})`).join('; ')}`,
  };
}

/**
 * Apply is one stage for the whole change: one trunk dot covers every code repo. The change's task count and its code
 * checks (the engine reads them change-wide, with each place's code change in the strip) are aggregated here once.
 */
function applyNode(detail: ChangeDetail, report: ChecksReport | null | undefined): GraphNode {
  const stage = actionOf(detail, 'Apply');
  // Update change belongs to the Update Specs dot, not here: a dot's panel lists only the stages it is about.
  const updateStage = actionOf(detail, 'Update change');
  const updateWaits = updateStage && !updateStage.enabled && !updateStage.running && updateStage.waitText ? ` Update change cannot start yet (${updateStage.waitText}).` : '';
  const checks = (report?.checks ?? []).map(checkOf);
  const tasks = detail.taskList ?? detail.tasks;
  const rounds = detail.sessions.filter((session) => session.openspec?.stage === 'Apply').length;
  const badge = checkBadge(checks);
  const roundNote = rounds > 1 ? ` ${plural(rounds, 'Apply session')} so far.` : '';
  const count = tasks && tasks.total > 0 ? `${tasks.done} of ${plural(tasks.total, 'task')} done.` : 'tasks.md has no tasks yet.';
  const upToDate = checks.filter((check) => check.state === 'done').length;
  const checked = `${checks.length ? ` Code checks: ${upToDate} of ${checks.length} up to date.` : ''}${updateWaits}`;
  const live = liveState(stage);
  const id = APPLY_NODE_ID;
  const extra = { badge, checks };
  const running = !!live?.running || checks.some((check) => check.running);
  if (live) return node(id, 'Apply', live.state, `Apply is working. ${count}${checked}${roundNote}`, stageAction(stage, 'Continue Apply', true), { ...extra, running });
  if (tasks && tasks.total > 0 && tasks.done === tasks.total) {
    const text = `Every task is done (${tasks.total}).${checked}${roundNote}`;
    const actions = [...sessionAction(stage), ...stageAction(stage, 'Run Apply again')];
    return badge
      ? node(id, 'Apply', 'current', text, actions, { ...extra, running })
      : node(id, 'Apply', 'done', text, actions, { ...extra, running });
  }
  if (tasks && tasks.done > 0) return node(id, 'Apply', 'current', `${count}${waits(stage, '')}${checked}${roundNote}`, [...stageAction(stage, 'Continue Apply', true), ...sessionAction(stage)], { ...extra, running });
  return node(id, 'Apply', 'todo', `${count}${waits(stage, '')}${checked}${roundNote}`, stageAction(stage, 'Start Apply', true), { ...extra, running });
}

/** A Sync session has finished: the change is past Update Specs (the same rule as the engine's `hasSynced`). */
const syncFinished = (detail: ChangeDetail): boolean => detail.sessions.some((session) =>
  session.openspec?.stage === 'Sync' && session.state !== 'running' && session.state !== 'needs' && session.state !== 'error' && session.state !== 'interrupted');

/**
 * Update Specs, on the trunk: the engine reads one specs fact per code repo, and this aggregates them into the one
 * change-wide dot — stale if any repo's code moved on, not done while any repo could not be compared, done only when
 * every repo is fresh. Once Sync has finished the change is past Update Specs: Sync merged the delta specs into
 * openspec/specs/, so a later code change no longer asks the user to run Update change (the Next suggestions rank
 * Archive alone; see the engine's next-candidates.ts).
 */
function specsNode(detail: ChangeDetail, facts: Invalidation[]): GraphNode {
  const stage = actionOf(detail, 'Update change');
  const live = liveState(stage);
  if (live) return node(SPECS_NODE_ID, SPECS_NODE_LABEL, live.state, 'Update change is bringing the specs in line with the code.', stageAction(stage, 'Update change', true), { running: live.running });
  if (syncFinished(detail)) return node(SPECS_NODE_ID, SPECS_NODE_LABEL, 'done', 'The change is synced: its delta specs were merged into openspec/specs/.', sessionAction(stage));
  const list = facts.filter((item) => item.artifact === 'specs');
  if (!list.length) return node(SPECS_NODE_ID, SPECS_NODE_LABEL, 'todo', 'Compared with the code once every task is done.', stageAction(stage, 'Update change'));
  const stale = list.filter((item) => item.state === 'stale');
  const unknown = list.filter((item) => item.state === 'unknown');
  const fresh = list.filter((item) => item.state === 'fresh');
  // The detail names every repo that is stale (and why), and any it could not compare beside them.
  if (stale.length) return node(SPECS_NODE_ID, SPECS_NODE_LABEL, 'stale', [...stale, ...unknown].map((item) => item.cause).join(' '), [...stageAction(stage, 'Update change', true), ...sessionAction(stage)]);
  if (unknown.length) return node(SPECS_NODE_ID, SPECS_NODE_LABEL, 'todo', unknown.map((item) => item.cause).join(' '), stageAction(stage, 'Update change'));
  const names = fresh.map((item) => item.repo).filter(Boolean);
  const sentence = names.length === list.length && names.length > 0
    ? `Nothing in ${names.join(', ')} changed after the delta specs and tasks.md were last updated.`
    : fresh.map((item) => item.cause).join(' ');
  return node(SPECS_NODE_ID, SPECS_NODE_LABEL, 'done', sentence, [...sessionAction(stage), ...stageAction(stage, 'Update change')]);
}

function commitNode(lane: string, target: TargetRepo | null, repo: ReportRepo | null, apply: StageAction | null): GraphNode {
  const id = `${lane}:Commit`;
  const changed = repo?.local?.changed ?? target?.changed ?? 0;
  const committed = !!repo?.pr || (repo?.local?.unpushed ?? 0) > 0;
  // The Commit step points at the session that is working on the code: the running one, else the last one.
  const open = apply?.running ? stageAction(apply, 'Continue Apply', true) : sessionAction(apply, true);
  if (changed > 0) {
    return node(id, 'Commit', 'current', `${plural(changed, 'file')} changed and not committed${committed ? ' (on top of earlier commits)' : ''}.`, open,
      { badge: { text: String(changed), tone: 'warn', tip: `${plural(changed, 'uncommitted file')}` } });
  }
  if (committed) return node(id, 'Commit', 'done', 'Everything is committed.');
  return node(id, 'Commit', 'todo', repo || target ? 'No commit of this change is seen yet.' : 'The repo could not be read.', open);
}

function pushNode(lane: string, repo: ReportRepo | null, openPr: StageAction | null): GraphNode {
  const id = `${lane}:Push`;
  const unpushed = repo?.local?.unpushed ?? 0;
  const behind = repo?.local?.behind ?? 0;
  const behindText = behind ? ` The branch is ${plural(behind, 'commit')} behind its remote.` : '';
  if (unpushed > 0) {
    return node(id, 'Push', 'current', `${plural(unpushed, 'commit')} not pushed yet.${behindText}`, stageAction(openPr, 'Push with Open PR', true),
      { badge: { text: `↑${unpushed}`, tone: 'warn', tip: `${plural(unpushed, 'commit')} not pushed` } });
  }
  if (repo?.pr) return node(id, 'Push', 'done', `The branch is on its remote.${behindText}`);
  return node(id, 'Push', 'todo', 'Nothing is pushed yet.');
}

function ciNode(lane: string, repo: ReportRepo | null): GraphNode {
  const id = `${lane}:CI`;
  const pr = repo?.pr ?? null;
  const url = pr ? [{ kind: 'url' as const, url: `${pr.url}/checks`, label: 'Open the checks on GitHub' }] : [];
  if (!pr) return node(id, 'CI', 'todo', 'Read from the pull request once there is one.');
  if (pr.state === 'MERGED') return node(id, 'CI', 'done', 'The pull request is merged.', url);
  if (repo!.notStarted) return node(id, 'CI', 'failed', `Checks did not start: ${repo!.notStarted}`, [{ ...url[0]!, primary: true }]);
  if (repo!.failingChecks.length) {
    const failing = repo!.failingChecks;
    return node(id, 'CI', 'failed', `Failing: ${failing.slice(0, 4).join(', ')}${failing.length > 4 ? ` and ${failing.length - 4} more` : ''}.`,
      [{ ...url[0]!, primary: true }], { badge: { text: String(failing.length), tone: 'error', tip: `${plural(failing.length, 'failing check')}` } });
  }
  if (repo!.pendingChecks) return node(id, 'CI', 'current', `${plural(repo!.pendingChecks, 'check')} still running.`, url, { running: true });
  return node(id, 'CI', 'done', 'Every check passes.', url);
}

/** The state of an environment's links for one lane: every one linked is done, any unreadable is current, else todo. */
const linkStateOf = (links: readonly LocalEnvLink[]): GraphState => {
  if (!links.length) return 'todo';
  if (links.every((link) => link.status === 'linked')) return 'done';
  if (links.some((link) => link.status === 'unknown')) return 'current';
  return 'todo';
};

/** One Link half: every link of one environment that touches this lane, outgoing or incoming (the Link column's pill
 * shows Local and K8s side by side, each with its own state). */
function linkNode(lane: string, env: LinkEnv, links: readonly LocalEnvLink[]): GraphNode {
  const id = `${lane}:Link:${env}`;
  const label = LINK_ENV_LABEL[env];
  // Linking and unlinking are the env rows of the picked step (and of the drawn line), not buttons of the dot.
  const show: GraphAction[] = [];
  const extra = { linkEnv: env, word: linkStateWord(linkStateOf(links)) };
  if (!links.length) return node(id, label, 'todo', `No ${env === 'local' ? 'local' : 'K8s'} link of this repo.`, show, extra);
  const state = linkStateOf(links);
  const names = links.map((link) => `${link.from} → ${link.to}`).join(', ');
  if (state === 'done') return node(id, label, 'done', `Linked: ${names}.`, show, extra);
  if (state === 'current') return node(id, label, 'current', `Could not read every link: ${names}.`, show, extra);
  return node(id, label, 'todo', `Not linked: ${links.filter((link) => link.status !== 'linked').map((link) => `${link.from} → ${link.to}`).join(', ')}.`, show, extra);
}

/**
 * The approval badge of a pull request, in the same words the report's approval flag uses: `${given}/${required}` when
 * the base branch requires approvals, "Approved" when the review approved but no count is known, and "1 approval" when
 * someone approved and the base requires none (so a review with one approval and no rule is not silently blank).
 */
function approvalBadge(approvals: number | null, required: number | null, review: string | null | undefined, number: number, known: boolean): GraphBadge | null {
  const given = approvals ?? (review === 'approved' ? null : 0);
  // Green only when the base branch requires approvals and has them: with no rule configured an approval is shown,
  // never as a pass. The count reads N/M where the requirement is known, and the plain count where it could not be
  // read (classic branch protection needs repo admin) — never "none required" for a guess.
  const unread = `the required number could not be read (classic branch protection needs admin)`;
  if (given === null) {
    return { text: 'Approved', tone: 'accent', tip: known ? `#${number} is approved (none required)` : `#${number} is approved; ${unread}` };
  }
  if (required) {
    return {
      text: `${given}/${required}`,
      tone: given >= required ? 'ok' : 'accent',
      tip: `${given} of ${plural(required, 'required approval')}`,
    };
  }
  if (!known) {
    return given > 0
      ? { text: plural(given, 'approval'), tone: 'accent', tip: `${plural(given, 'approval')} on #${number}; ${unread}` }
      : null;
  }
  return given > 0
    ? { text: `${given}/${given}`, tone: 'accent', tip: `${plural(given, 'approval')} on #${number}, none required` }
    : null;
}

function prNode(lane: string, target: TargetRepo | null, repo: ReportRepo | null, openPr: StageAction | null): GraphNode {
  const id = `${lane}:PR`;
  const reported = repo?.pr ?? null;
  const listed = target?.pr ?? null;
  const pr = reported ?? listed;
  if (!pr) {
    const live = liveState(openPr);
    if (live) return node(id, 'PR', live.state, 'Open PR is writing the description and opening the pull request.', stageAction(openPr, 'Start Open PR', true), { running: live.running });
    return node(id, 'PR', 'todo', `No pull request yet.${waits(openPr, '')}`, stageAction(openPr, 'Start Open PR', true));
  }
  const web: GraphAction = { kind: 'url', url: pr.url, label: `Open #${pr.number} on GitHub` };
  if (pr.state === 'MERGED') return node(id, 'PR', 'done', `#${pr.number} is merged.`, [web]);
  if (pr.state === 'CLOSED') return node(id, 'PR', 'failed', `#${pr.number} was closed without merging.`, [web]);
  const open = repo?.comments?.open ?? 0;
  const conflict = listed?.conflict === true;
  const approvals = reported?.approvals ?? listed?.approvers?.length ?? null;
  const required = reported?.requiredApprovals ?? null;
  // Whether the requirement was readable: true when a rule was read (a count, or none); an older report without the
  // flag is treated as unknown, so the badge never claims "none required" on a guess.
  const requiredKnown = required !== null || reported?.requiredApprovalsKnown === true;
  const behind = reported?.behindBy ?? 0;
  const changesRequested = pr.review === 'changes_requested';
  const blockers = [
    conflict ? 'conflicts with its base' : '',
    changesRequested ? 'changes are requested' : '',
    behind > 0 ? `${plural(behind, 'commit')} behind its base` : '',
    open ? plural(open, 'open comment') : '',
    pr.draft ? 'it is a draft' : '',
    required && approvals !== null && approvals < required ? `${approvals} of ${plural(required, 'approval')}` : '',
  ].filter(Boolean);
  const badge: GraphBadge | null = conflict
    ? { text: 'conflict', tone: 'error', icon: 'triangle-alert', tip: 'Merging would conflict with its base' }
    : changesRequested
      ? { text: 'changes', tone: 'error', icon: 'circle-alert', tip: 'A reviewer requested changes' }
      : behind > 0
        ? { text: `${behind} behind`, tone: 'warn', icon: 'git-branch', tip: `${plural(behind, 'commit')} behind its base branch` }
        : open
          ? { text: String(open), tone: 'error', icon: 'message-square', tip: plural(open, 'open review comment') }
          : pr.draft
            ? { text: 'draft', tone: 'accent', tip: 'This pull request is still a draft' }
            : approvalBadge(approvals, required, pr.review, pr.number, requiredKnown);
  const actions: GraphAction[] = [{ ...web, primary: true }];
  if (blockers.length) return node(id, 'PR', 'current', `#${pr.number}: ${blockers.join(', ')}.`, actions, { badge, word: 'open' });
  return node(id, 'PR', 'done', `#${pr.number} has what it needs to merge.`, actions, { badge });
}

function mergeNode(lane: string, target: TargetRepo | null, repo: ReportRepo | null, pr: GraphNode, ci: GraphNode): GraphNode {
  const id = `${lane}:Merge`;
  const remote = repo?.pr ?? target?.pr ?? null;
  const state = remote?.state;
  const web: GraphAction[] = remote ? [{ kind: 'url', url: remote.url, label: `Open #${remote.number} on GitHub`, primary: true }] : [];
  if (state === 'MERGED') return node(id, 'Merge', 'done', `#${remote!.number} is merged.`);
  if (state === 'OPEN' && pr.state === 'done' && ci.state === 'done') return node(id, 'Merge', 'current', 'Ready to merge on GitHub.', web, { word: 'ready' });
  if (state === 'OPEN') return node(id, 'Merge', 'todo', 'Waits for the review and CI.', web);
  return node(id, 'Merge', 'todo', 'Waits for a pull request.');
}

interface GraphLinks {
  /** Per lane, the links that start from one of its services (all environments). */
  own: Map<string, LocalEnvLink[]>;
  /** Per lane, the links from another repo or service that point at one of its services (all environments). */
  incoming: Map<string, LocalEnvLink[]>;
  /** Per lane, the links to another lane: one entry per target lane and environment (local ↔ local, k8s ↔ k8s). */
  between: Map<string, GraphLink[]>;
}

function linksOf(targets: TargetRepo[], env: LocalEnvStatus | null | undefined): GraphLinks {
  const own = new Map<string, LocalEnvLink[]>();
  const incoming = new Map<string, LocalEnvLink[]>();
  const between = new Map<string, GraphLink[]>();
  if (!env) return { own, incoming, between };
  const groups = groupEnv(targets, env.services, env.links);
  // Which lane each service belongs to, so a link's target lane is matched the same way as its target service.
  const serviceLane = new Map<string, string | null>();
  for (const service of env.services) serviceLane.set(service.name.toLowerCase(), repoOfService(service, targets)?.name ?? null);
  const laneOfTarget = (link: LocalEnvLink): string | null => {
    const name = link.to.toLowerCase();
    return serviceLane.has(name) ? serviceLane.get(name) ?? null : repoOfService({ name: link.to, repo: null }, targets)?.name ?? null;
  };
  const laneOfSource = (link: LocalEnvLink): string | null => {
    const name = link.from.toLowerCase();
    return serviceLane.has(name) ? serviceLane.get(name) ?? null : repoOfService({ name: link.from, repo: link.repo }, targets)?.name ?? null;
  };
  for (const [name, group] of groups.byRepo) {
    const links = group.links.filter((link) => !link.auto);
    if (!links.length) continue;
    own.set(name, links);
    // Per target lane, its links split by environment: each becomes its own line to the matching dot of that lane.
    const to = new Map<string, Map<LinkEnv, LocalEnvLink[]>>();
    for (const link of links) {
      const target = laneOfTarget(link);
      if (!target || target === name) continue;
      const byEnv = to.get(target) ?? new Map<LinkEnv, LocalEnvLink[]>();
      to.set(target, byEnv);
      const key = linkEnv(link);
      byEnv.set(key, [...(byEnv.get(key) ?? []), link]);
    }
    const lines: GraphLink[] = [];
    for (const [target, byEnv] of to) {
      for (const key of LINK_ENV_ORDER) {
        const list = byEnv.get(key);
        if (!list?.length) continue;
        lines.push({ id: linkId(name, target, key), from: name, to: target, env: key, ids: list.map((link) => link.id), state: linkStateOf(list) });
      }
    }
    between.set(name, lines);
  }
  // Incoming links: another lane's (or an unmatched service's) link to a service of this lane. A repo's own link to its
  // own service stays with its outgoing links, never listed twice.
  for (const link of env.links) {
    if (link.auto) continue;
    const source = laneOfSource(link);
    const target = laneOfTarget(link);
    if (!target || target === source) continue;
    incoming.set(target, [...(incoming.get(target) ?? []), link]);
  }
  return { own, incoming, between };
}

/**
 * The store's commit step. Only the change's own files count (the rest of the store is someone else's work), and
 * "Commit with Open PR" is the stage that commits them: Open PR commits and pushes the store's openspec files.
 */
function specsCommitNode(repo: ReportRepo, changeFiles: number | null, openPr: StageAction | null): GraphNode {
  const id = `${SPECS_LANE}:Commit`;
  const committed = !!repo.pr || (repo.local?.unpushed ?? 0) > 0;
  const commit = stageAction(openPr, 'Commit with Open PR', true);
  if (changeFiles && changeFiles > 0) {
    return node(id, 'Commit', 'current', `${plural(changeFiles, 'change file')} under openspec/ not committed${committed ? ' (on top of earlier commits)' : ''}.`, commit,
      { badge: { text: String(changeFiles), tone: 'warn', tip: `${plural(changeFiles, 'uncommitted change file')}` } });
  }
  if (committed) return node(id, 'Commit', 'done', 'The change files are committed.');
  return node(id, 'Commit', 'todo', 'No commit of the change files is seen yet.', commit);
}

/** What the report read of the store, or, without it, what the repos listing knows (the pull request alone). */
function specsRepoOf(input: GraphInput): { repo: ReportRepo; changeFiles: number | null } | null {
  // A code lane that is the store itself already carries the same branch and pull request: never draw it twice.
  if (input.repos?.repos.some((target) => target.self)) return null;
  const read = input.report?.specs;
  if (read) return { repo: { ...read, flags: [] }, changeFiles: read.changeFiles };
  const store = input.repos?.store;
  if (!store || (!store.current && !store.repo && !store.pr)) return null;
  const pr = store.pr;
  return {
    changeFiles: null,
    repo: {
      name: SPECS_LANE, self: true, host: store.host, repo: store.repo, branch: input.repos!.branch, current: store.current,
      pr: pr ? { number: pr.number, title: pr.title, url: pr.url, state: pr.state, draft: pr.draft, review: pr.review ?? null, ...(pr.approvers && { approvals: pr.approvers.length }) } : null,
      failingChecks: pr?.checks?.failing ? [plural(pr.checks.failing, 'check')] : [],
      pendingChecks: pr?.checks?.pending ?? 0,
      comments: null, local: null, flags: [],
    },
  };
}

/** The specs lane: Commit, Push, PR, CI and Merge of the store's pull request, with the code lanes' words and actions. */
function specsLane(input: GraphInput, openPr: StageAction | null): GraphLane | null {
  const found = specsRepoOf(input);
  if (!found) return null;
  const { repo, changeFiles } = found;
  const pr = prNode(SPECS_LANE, null, repo, openPr);
  const ci = ciNode(SPECS_LANE, repo);
  return {
    name: SPECS_LANE, kind: 'specs', holdsSpecs: false, links: [],
    linkIds: { local: [], k8s: [] }, incomingIds: { local: [], k8s: [] },
    nodes: [specsCommitNode(repo, changeFiles, openPr), pushNode(SPECS_LANE, repo, openPr), pr, ci, mergeNode(SPECS_LANE, null, repo, pr, ci)],
  };
}

export function changeGraph(input: GraphInput): ChangeGraph {
  const { detail } = input;
  const facts = input.next?.invalidations ?? [];
  // Every picked code repo is a lane, the store folder itself included when the change picked it as its code repo.
  const targets = [...(input.repos?.repos ?? [])];
  const reportRepos = input.report?.repos ?? [];
  // The change's own repos when known, else whatever the report read.
  const names = targets.length ? targets.map((repo) => repo.name) : reportRepos.filter((repo) => !repo.self).map((repo) => repo.name);
  const links = linksOf(targets, input.env);
  const apply = actionOf(detail, 'Apply');
  const openPr = actionOf(detail, 'Open PR');
  const codeLanes: GraphLane[] = names.map((name) => {
    const target = targets.find((repo) => repo.name === name) ?? null;
    const repo = reportRepos.find((item) => sameName(item.name, name)) ?? null;
    const pr = prNode(name, target, repo, openPr);
    const ci = ciNode(name, repo);
    const own = links.own.get(name) ?? [];
    const inLinks = links.incoming.get(name) ?? [];
    const byEnv: Record<LinkEnv, LocalEnvLink[]> = { local: [], k8s: [] };
    const incomingByEnv: Record<LinkEnv, LocalEnvLink[]> = { local: [], k8s: [] };
    for (const link of inLinks) incomingByEnv[linkEnv(link)].push(link);
    for (const link of [...own, ...inLinks]) {
      const key = linkEnv(link);
      if (!byEnv[key].some((item) => item.id === link.id)) byEnv[key].push(link);
    }
    return {
      name,
      kind: 'code',
      holdsSpecs: target?.self === true,
      links: links.between.get(name) ?? [],
      linkIds: { local: byEnv.local.map((link) => link.id), k8s: byEnv.k8s.map((link) => link.id) },
      incomingIds: { local: incomingByEnv.local.map((link) => link.id), k8s: incomingByEnv.k8s.map((link) => link.id) },
      nodes: [
        commitNode(name, target, repo, apply),
        pushNode(name, repo, openPr),
        pr,
        ci,
        linkNode(name, 'local', byEnv.local),
        linkNode(name, 'k8s', byEnv.k8s),
        mergeNode(name, target, repo, pr, ci),
      ],
    };
  });
  const empty = codeLanes.length ? null : input.repos?.warning ?? (input.repos ? 'This change has no code repos yet: add one below, or let the agent record them with the openspec_repos tool.' : 'Reading the code repos…');
  // The specs lane is the one fixed lane: always first, and drawn even when the change has no code repo yet.
  const specs = specsLane(input, openPr);
  const lanes = specs ? [specs, ...codeLanes] : codeLanes;
  const related = (input.related?.prs ?? []).map(relatedOf);
  return { start: [proposeNode(detail), reviewNode(detail, facts), applyNode(detail, input.checks), specsNode(detail, facts)], lanes, related, end: endNodes(detail, lanes, related), empty };
}

/** A tracked pull request of another repo: merged is done, closed failed, open in progress (with what it still needs). */
function relatedOf(pr: RelatedPrState): GraphRelated {
  const id = `related:${pr.repo}#${pr.number}`;
  const label = `${pr.repo.split('/').pop()}#${pr.number}`;
  const base = { id, label, url: pr.url, badge: null };
  const title = pr.title ? `${pr.title}. ` : '';
  if (pr.error && !pr.state) return { ...base, state: 'todo', detail: `Could not be read: ${pr.error}` };
  if (pr.state === 'MERGED') return { ...base, state: 'done', detail: `${title}Merged.` };
  if (pr.state === 'CLOSED') return { ...base, state: 'failed', detail: `${title}Closed without merging.` };
  const needs = [
    pr.conflict ? 'conflicts with its base' : '',
    pr.draft ? 'it is a draft' : '',
    pr.requiredApprovals && pr.approvals !== null && pr.approvals < pr.requiredApprovals ? `${pr.approvals} of ${plural(pr.requiredApprovals, 'approval')}` : '',
    pr.behindBy ? `${plural(pr.behindBy, 'commit')} behind its base` : '',
  ].filter(Boolean);
  const behind = pr.behindBy ?? 0;
  const badge: GraphBadge | null = pr.conflict
    ? { text: 'conflict', tone: 'error' as GraphTone, tip: 'Merging would conflict with its base' }
    : behind > 0
      ? { text: `${behind} behind`, tone: 'warn' as GraphTone, icon: 'git-branch', tip: `${plural(behind, 'commit')} behind its base branch` }
      : approvalBadge(pr.approvals, pr.requiredApprovals, null, pr.number, pr.requiredApprovalsKnown === true)
        ?? (pr.approval
          ? { text: pr.approval.text, tone: 'accent' as GraphTone, tip: pr.requiredApprovalsKnown === true ? `${pr.approval.text} on #${pr.number}, none required` : `${pr.approval.text} on #${pr.number}; the required number could not be read (classic branch protection needs admin)` }
          : null);
  return { ...base, badge, state: 'current', word: 'open', detail: `${title}Open${needs.length ? `: ${needs.join(', ')}` : ', waiting to merge'}. Sync waits for it.` };
}

/**
 * The picked step per slot: a slot is a lane (any of its steps, it lane box or a link line between lanes), or `trunk`
 * for the change's own steps and `other` for the related pull requests. Picking another item of the same slot
 * replaces it; picking the same one again closes it. Returns a new map (the state stays plain data).
 */
export function togglePick(ids: Readonly<Record<string, string>>, slot: string, id: string): Record<string, string> {
  const next = { ...ids };
  if (next[slot] === id) delete next[slot];
  else next[slot] = id;
  return next;
}

/** The ids of what can be picked besides the dots: a repo's name, the line between two linked branches, tracking a related PR. */
export const repoId = (name: string): string => `repo:${name}`;
export const linkId = (from: string, to: string, env: LinkEnv): string => `link:${from}>${to}:${env}`;
export const TRACK_ID = 'related:+';

/**
 * One entry of the step panel's action area: a button when it can run, or a disabled button with the sentence that
 * says why it waits. There is no ⋯ menu in the panel: it has the room to list the actions itself.
 */
export interface PanelAction {
  /** Stable key for the list. */
  key: string;
  label: string;
  /** Why a disabled action cannot run now; null for one that can. */
  reason: string | null;
  disabled: boolean;
  /** The panel's leading action (drawn like Next). */
  primary: boolean;
  /** The tooltip: what pressing it does, or what it waits for. */
  tip: string | null;
  /** A session of this action is already working: the button shows the running sheen and opens that session. */
  running?: boolean;
  /** `change`: this action runs once for the whole change (every code repo), not for the lane it is shown in. */
  scope?: 'change';
  action: GraphAction | { kind: 'quickArchive' };
}

const nodeEntry = (action: GraphAction): PanelAction => {
  const running = (action.kind === 'stage' || action.kind === 'check') && action.running === true;
  const name = action.kind === 'stage' ? stageActionLabel(action.stage) : action.kind === 'check' ? action.name : '';
  return {
    key: `node:${action.kind}:${action.kind === 'stage' ? action.stage : action.kind === 'session' ? action.sessionId : action.kind === 'url' ? action.url : action.kind === 'check' ? action.name : ''}:${action.label}`,
    label: action.label, reason: null, disabled: false, primary: !!action.primary,
    tip: running ? `${name} is ${action.label.startsWith('Answer the') ? 'waiting for you' : 'running'}: open its session` : null,
    ...(running ? { running: true } : {}),
    ...('scope' in action && action.scope === 'change' ? { scope: 'change' as const } : {}),
    action,
  };
};

/** What a stage action's button says: what happens, in the app's words ("Run Review again", "Start Apply"). */
function stageLabelFor(stage: StageAction): string {
  const label = stageActionLabel(stage.name);
  if (stage.running) return liveLabel(stage.name, stage.running.state);
  // What cannot run yet keeps its plain stage name beside the sentence that says what it waits for.
  if (!stage.enabled) return label;
  // The Summary stage's own wording is already a verb phrase ("Generate Human Summary"): it is not prefixed with Start.
  if (stage.name === 'Summary') return label;
  return stage.lastRun || stage.followUp ? `Run ${label} again` : `Start ${label}`;
}

function stageEntry(stage: StageAction): PanelAction {
  const live = liveRunAction('stage', stage.name, stage.running);
  if (live) {
    const needs = stage.running!.state === 'needs';
    return {
      key: `stage:${stage.name}`, label: live.label, reason: null, disabled: false, primary: false, running: true,
      tip: `${stageActionLabel(stage.name)} is ${needs ? 'waiting for you' : 'running'}: open its session`,
      ...(live.scope === 'change' ? { scope: 'change' as const } : {}),
      action: live,
    };
  }
  const label = stageLabelFor(stage);
  const wait = stage.waitText ?? 'not available yet';
  const scope = changeWideStage(stage.name) ? { scope: 'change' as const } : {};
  return {
    key: `stage:${stage.name}`, label, reason: stage.enabled ? null : wait, disabled: !stage.enabled, primary: false,
    tip: stage.enabled ? (stage.followUp ? `${stage.followUp.reason}: starts a follow-up session` : `Start ${stageActionLabel(stage.name)}`) : wait,
    ...scope,
    action: { kind: 'stage', stage: stage.name, label, ...scope },
  };
}

/**
 * Everything the step panel of `step` offers, inline: the picked item's own actions first, then the other stage actions
 * of its step (the ones OpenSpec progress keeps in its step's ⋯ menu), and Quick archive on Archive. An action the
 * picked item already offers is not repeated; one that cannot run yet stays listed with the sentence that says why.
 * When none is marked primary, the one that is Next leads.
 */
export function stepPanelActions(
  detail: ChangeDetail,
  step: OpenSpecStep | null,
  nodeActions: GraphAction[],
  nextStage: string | null,
  checks: string[] = [],
  stages: string[] | null = null,
): PanelAction[] {
  const out: PanelAction[] = nodeActions.map(nodeEntry);
  if (detail.archived || !step) return out;
  const covers = (stage: StageAction) => out.some((entry) => {
    const action = entry.action;
    if (action.kind === 'stage') return action.stage === stage.name;
    if (action.kind === 'session') return action.sessionId === stage.running?.sessionId || action.sessionId === stage.lastRun?.sessionId;
    return false;
  });
  const listed = menuActions(detail.actions, step, detail.next?.name, checks);
  for (const stage of stages ? listed.filter((item) => stages.includes(item.name)) : listed) {
    if (!covers(stage)) out.push(stageEntry(stage));
  }
  if (step === 'Archive') {
    const archive = detail.actions.find((action) => action.name === 'Archive') ?? null;
    const ready = !!archive?.enabled && !archive.running;
    out.push({
      key: 'stage:Quick archive',
      label: 'Quick archive',
      reason: ready ? null : archive?.running ? 'Archive is already running' : archive?.waitText ?? 'not available yet',
      disabled: !ready,
      primary: false,
      tip: ready ? 'Archive with the OpenSpec CLI right now (openspec archive --json -y), without an agent session' : `Quick archive waits: ${archive?.waitText ?? 'not available yet'}`,
      action: { kind: 'quickArchive' },
    });
  }
  if (nextStage && !out.some((entry) => entry.primary && !entry.disabled)) {
    const lead = out.find((entry) => !entry.disabled && entry.action.kind === 'stage' && entry.action.stage === nextStage);
    if (lead) lead.primary = true;
  }
  return out;
}

/**
 * The stages a picked item's panel may list beside its own dot's actions: only the stage(s) that dot is about. The
 * Apply group's other stages (Local env, K8s env, …) belong to no dot and are not repeated under every dot of the
 * group; they stay reachable from the OpenSpec progress tab's stage actions and the ranked Next suggestions.
 */
export function menuStagesOf(id: string): string[] {
  if (id === 'trunk:Propose' || id === 'trunk:Review') return ['Propose', 'Review', 'Open PR', 'Summary'];
  if (id === SPECS_NODE_ID) return ['Update change'];
  if (id === 'trunk:Sync' || id === 'trunk:Archive') return ['Sync', 'Archive'];
  if (id.endsWith(':Apply')) return ['Apply'];
  return [];
}

/** The stage step whose actions a dot's panel carries (the same stage groups as OpenSpec progress's step rail), or null. */
export function menuStepOf(id: string): 'Propose' | 'Apply' | 'Archive' | null {
  if (id === 'trunk:Propose' || id === 'trunk:Review') return 'Propose';
  if (id === SPECS_NODE_ID) return 'Apply';
  if (id === 'trunk:Sync' || id === 'trunk:Archive') return 'Archive';
  if (id.endsWith(':Apply')) return 'Apply';
  return null;
}

/**
 * How a dot's state is said in words (tooltips, aria-labels, the step panel). "in progress" is said only by a dot
 * that is actually working (`running`: a session of the step, or the CI checks, working right now). A dot that is
 * `current` while nothing runs — files changed and not committed, commits not pushed, tasks half done, an open pull
 * request, a link that could not be read — says CURRENT_IDLE_WORD instead, so no tooltip claims a session is working
 * when none is.
 */
export const STATE_WORD: Record<GraphState, string> = {
  done: 'done', current: 'in progress', stale: 'may be out of date', failed: 'failed', needs: 'waits for you', todo: 'not yet',
};

/** What a `current` dot that nothing is working on says: it is not done, and no session is in progress. */
export const CURRENT_IDLE_WORD = 'not finished';

/** The word a dot's state is said with: its own when it has one, else the state's (see STATE_WORD). */
export function stateWord(state: GraphState, running: boolean, word?: string | null): string {
  if (word) return word;
  if (state === 'current' && !running) return CURRENT_IDLE_WORD;
  return STATE_WORD[state];
}

/** The hue a branch keeps wherever it is drawn: the app's "kind" tokens, in turn. */
const LANE_HUES = ['var(--stage-env)', 'var(--stage-pr)', 'var(--lead-master)', 'var(--subagent)', 'var(--lead-workspace-master-text)', 'var(--diff-add-text)'];
export const laneHue = (index: number): string => LANE_HUES[index % LANE_HUES.length]!;
export const TRUNK_HUE = 'var(--primary)';
/** The specs lane keeps the trunk's hue (it is the change's own spec files), so the code lanes keep theirs. */
export const SPECS_HUE = TRUNK_HUE;
/** A lane's hue by its place in the graph: the specs lane is not counted, so adding it does not recolour the code lanes. */
export const graphLaneHue = (graph: ChangeGraph, index: number): string =>
  graph.lanes[index]?.kind === 'specs' ? SPECS_HUE : laneHue(index - graph.lanes.slice(0, index).filter((lane) => lane.kind === 'specs').length);

const allNodes = (graph: ChangeGraph): GraphNode[] => [...graph.start, ...graph.lanes.flatMap((lane) => lane.nodes), ...graph.end];

export const nodeById = (graph: ChangeGraph, id: string | null): GraphNode | null => (id ? allNodes(graph).find((item) => item.id === id) ?? null : null);

/** The lane a dot is on (null for the trunk) and that lane's index. */
export function laneOf(graph: ChangeGraph, id: string): { name: string; index: number } | null {
  const index = graph.lanes.findIndex((lane) => lane.nodes.some((item) => item.id === id));
  return index < 0 ? null : { name: graph.lanes[index]!.name, index };
}

/** The dot to show when the user has picked none: the one the next step acts on, else the most urgent one. */
export function focusNode(graph: ChangeGraph, nextStage: string | null): GraphNode | null {
  const nodes = allNodes(graph);
  if (nextStage) {
    const acting = nodes.find((item) => item.actions.some((action) => action.kind === 'stage' && action.stage === nextStage && action.primary));
    if (acting) return acting;
  }
  for (const state of ['needs', 'failed', 'stale', 'current'] as const) {
    const found = nodes.find((item) => item.state === state);
    if (found) return found;
  }
  // Nothing is urgent: the first step that has not happened yet, so the card is never empty.
  return nodes.find((item) => item.state === 'todo') ?? nodes[0] ?? null;
}

/** What a picked item's detail panel draws under its head: only the parts of the body it gives to ChangeGraphColumn. */
export type PanelBodyKind = 'propose' | 'review' | 'apply' | 'commit' | 'plain' | 'related' | 'repo' | 'env' | 'pr';

export interface PanelDetailInput {
  id: string;
  /** The picked step's visible label (Commit, Local link, Related PRs...). */
  label: string;
  state: GraphState;
  body: PanelBodyKind;
  text: string;
  reviewGate?: string | null;
  reviewOverride?: boolean;
}

/**
 * The prose a graph step's detail panel shows, if any. The panel hangs under the lane/dot that already shows the repo,
 * its state and its badge, and its buttons carry their own waits; text stays only when it adds a fact those do not
 * (the files Propose wrote, a review verdict, why specs are stale, which PRs block Sync, failing check names, what a
 * link writes, or a repo that could not be read). Restated counts, states, actions and the review gate already shown
 * beside its Apply anyway row are left out.
 */
export function panelDetailText(input: PanelDetailInput): string {
  const { id, label, state, body, text, reviewGate, reviewOverride } = input;
  if (!text || body === 'apply' || body === 'related') return '';
  // The lane pick's summary restates the dots above it; its env rows and PR line are the detail.
  if (id.startsWith('repo:')) return '';
  if (label === 'Commit') return /could not be read/i.test(text) ? text : '';
  if (label === 'Push') return /The branch is .*?behind its remote\./.exec(text)?.[0] ?? '';
  if (label === 'Merge') return '';
  if (label === 'CI') return state === 'failed' || state === 'current' ? text : '';
  if (label === 'PR') return state === 'current' ? text : '';
  if (label === 'Sync') return state === 'todo' && /^Waits for /.test(text) ? text : '';
  if (label === 'Archive') return /^Archived/.test(text) ? text : '';
  const withoutWait = text.replace(/\s+Waits[^.]*\.$/, '');
  if (label === 'Review') {
    if (state === 'current' && / is reading /.test(text)) return '';
    let out = withoutWait;
    if (reviewGate) out = out.replace(` ${reviewGate}.`, '').replace(`${reviewGate}.`, '');
    if (reviewOverride) out = out.replace(' You chose Apply anyway for this change.', '');
    return out.trim();
  }
  if (label === 'Propose') {
    if (state === 'current' && / is writing /.test(text)) return '';
    return withoutWait.trim();
  }
  return text;
}

/** What hovering a step says: its state, its badge and, for Apply, every code check nested in it. */
export function nodeTip(item: GraphNode): string {
  const word = stateWord(item.state, item.running, item.word);
  const head = `${item.linkEnv ? `${item.label} link` : item.label}: ${word}${item.badge ? ` · ${item.badge.tip}` : ''}`;
  // Apply's task count, check count and sessions stay in its tooltip now that its detail shows only actions and checks.
  const prose = item.label === 'Apply' && item.detail ? `\n${item.detail}` : '';
  if (!item.checks.length) return `${head}${prose}`;
  return `${head}${prose}\nCode checks\n${item.checks.map((check) => `${CHECK_MARK[check.state]} ${check.name} · ${CHECK_WORD[check.state]}`).join('\n')}`;
}

/** A ranked next step, and the stage a click opens (null when it is not a stage the panel can start). */
export interface GraphNext {
  label: string;
  reason: string;
  stage: string | null;
  /** The top step is the engine's own Next that runs the due code checks (as one run, like the Checks strip). */
  runsChecks: boolean;
  /**
   * A session of the option's stage is already working (or waits for the user): the button keeps its place, shows the
   * running sheen, and a click opens that session instead of starting another.
   */
  running?: { sessionId: string; stage: string } | null;
  /** `change`: the option runs a stage (or the code checks) that acts on every code repo of the change. */
  scope?: 'change';
  /** What the change's Change Master is asked to do, for a step no stage stands for. */
  prompt?: string;
}

function stageOfAction(action: NextAction, detail: ChangeDetail): string | null {
  if (action.kind === 'openspec_stage') return action.stage;
  const mapped = (OPENSPEC_STAGE_ACTIONS as Record<string, string>)[action.kind];
  if (!mapped) return null;
  if (mapped === 'next') return detail.next?.enabled && !detail.next.checks ? detail.next.name : null;
  return mapped;
}

/** The ranked next steps for the graph header, capped to the same four the engine offers elsewhere. */
export function graphNextChoices(next: ChangeNextSteps | null | undefined, detail: ChangeDetail, limit = MAX_NEXT_STEPS): GraphNext[] {
  if (!next || detail.archived) return [];
  return next.candidates.slice(0, limit).map((candidate): GraphNext => {
    // The engine's Next standing for the due code checks: offered as one run of them, as OpenSpec progress's Next does.
    const mapped = (OPENSPEC_STAGE_ACTIONS as Record<string, string>)[candidate.action.kind];
    if (mapped === 'next' && detail.next?.checks && detail.next.enabled) {
      // The due code checks are change-wide: one run for the whole change.
      return { label: candidate.label, reason: candidate.reason, stage: null, runsChecks: true, scope: 'change' };
    }
    // A request for the Change Master (resolve a conflict, fix failing checks): one press sends it.
    if (candidate.action.kind === 'send_prompt') return { label: candidate.label, reason: candidate.reason, stage: null, runsChecks: false, prompt: candidate.action.prompt };
    const stage = stageOfAction(candidate.action, detail);
    const action = stage ? actionOf(detail, stage) : null;
    // A stage that cannot start now is shown, not offered — unless it is already running: then the button opens that run.
    const live = stage && action?.running ? { sessionId: action.running.sessionId, stage: action.name } : null;
    const startable = !!stage && (!action || (action.enabled && !action.running));
    const scope = changeWideStage(stage) ? { scope: 'change' as const } : {};
    return { label: candidate.label, reason: candidate.reason, stage: startable ? stage : null, runsChecks: false, ...(live ? { running: live } : {}), ...scope };
  });
}

/** The top-ranked next step (kept for callers that only need the lead suggestion). */
export function graphNext(next: ChangeNextSteps | null | undefined, detail: ChangeDetail): GraphNext | null {
  return graphNextChoices(next, detail, 1)[0] ?? null;
}

/** The engine's own Next, for when the next-steps ranking has not been read yet (or says nothing). */
export function engineNext(detail: ChangeDetail): GraphNext | null {
  const next = detail.next;
  if (!next || detail.archived) return null;
  const action = actionOf(detail, next.name);
  const startable = next.enabled && !action?.running;
  const live = action?.running ? { sessionId: action.running.sessionId, stage: action.name } : null;
  const scope = changeWideStage(next.name) || next.checks ? { scope: 'change' as const } : {};
  return {
    label: next.text, reason: next.enabled ? '' : next.waitText ?? '',
    stage: startable && !next.checks ? next.name : null, runsChecks: startable && !!next.checks,
    ...(live ? { running: live } : {}),
    ...scope,
  };
}
