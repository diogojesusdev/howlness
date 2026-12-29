import type {
  ChangeCost,
  ChangeDetail,
  ChangeFiles,
  ChangeRepos,
  ChecksReport,
  ChecksRunResult,
  CodeChange,
  OpenSpecSchemaInfo,
  Scope,
  SessionSummary,
  StagePreview,
  StageStartInput,
} from '@howlness/protocol';
import { scopeStageSettingsFor, stageDefaultsFor, stageSettingsFor } from '@howlness/protocol';
import fs from 'node:fs';
import path from 'node:path';
import type { SettingsStore } from '../../config.js';
import { getAgent } from '../../agents.js';
import { cliToolMode } from '../../cli-tools.js';
import { LeadLocks, leadRole } from '../../coordination.js';
import { JIRA_SERVER_NAME } from '../../mcp-jira.js';
import { paths } from '../../paths.js';
import { repoStatus } from '../../git.js';
import type { SessionHost } from '../../sessions.js';
import { listSkills } from '../../skills.js';
import { changeDetail, changeIdFrom, changeNames, createChangeFolder, removeEmptyChange } from './changes.js';
import type { ChangeHomes } from './homes.js';
import { pairRenames } from './rename.js';
import { canonicalCheckName, checkNames, checkStates, checksToStart, mergedPair, MERGED_CHECK, orderChecks, readCodeChange, supersededSessions, type CheckOperation } from './checks.js';
import { codeStateNote, dirtyWarning, readRuns, toCodeState, writeRun } from './codeState.js';
import { LOCAL_ENV_STAGE } from './custom.js';
import { K8S_ENV_STAGE } from './feature-env.js';
import { changeCostSessions, creditsByStep, type RemovedCosts } from './cost.js';
import { describeTargets, OPEN_PR, openPrGate, type ChangeRef, type TargetRepos } from './repos.js';
import { readSchema } from './schema.js';
import {
  actionClashes,
  actionEnabled,
  actionWaitText,
  changeStep,
  clashText,
  composeFollowUpPrompt,
  composeStagePrompt,
  coordinationGate,
  normalizeStageDefaults,
  resolveStageSkill,
  stageByName,
  stageChoice,
  stageDefaults,
  stageFollowUp,
  stageNeedsRepos,
  stageRuns,
  stageSkillCandidates,
  stageVariables,
  nextOf,
  stageView,
  type SkillLike,
  type StageChange,
  type StageDef,
} from './stages.js';
import type { OpenSpecState } from './state.js';
import { summaryState } from './summary.js';

/**
 * Starts the sessions of a change's stages: composes the prompt (full or
 * follow-up), picks the preset, model, thinking and skill, and creates the
 * session tagged `{ change, stage }`. Refuses with 409 and the reason when the
 * stage would clash with a running one or its gate is closed: the buttons are
 * only a convenience, the rules live here.
 */

/** What the runner needs from the core session host (a structural subset, so tests can pass a fake). */
export type StageSessionHost = Pick<SessionHost, 'create' | 'summaries'>;

export interface RunnerDeps {
  sessions: StageSessionHost;
  /** Archives (or brings back) a session without the lead protection: a Change Master follows its change. */
  /** Archives or restores a session by the engine's own rule; `why` is kept with the record (`system:<rule>`). */
  archive?: (sessionId: string, archived: boolean, why?: string) => void;
  /** Moves every session of a change to its new name (the change folder was renamed). */
  rebind?: (scopeId: string, from: string, to: string) => string[];
  state: OpenSpecState;
  settings: Pick<SettingsStore, 'get'>;
  /** Skills visible in a folder (default: the engine's `listSkills`). */
  skills?: (cwd: string, scopeId?: string | null) => SkillLike[];
  /** The skills the Change Master's preset itself picks (default: the resolved agent's `skills`). */
  presetSkills?: (presetId: string, cwd: string, scopeId: string) => string[];
  /** Sets an existing session's picked skills when it has none yet (default: none). */
  configure?: (sessionId: string, patch: { skills: string[] }) => Promise<SessionSummary | void> | SessionSummary | void;
  /** Headless sessions have no ask_user tool: stage prompts ask in the reply instead. */
  headless?: boolean;
  /** The branch a folder is on (default: git). */
  branch?: (cwd: string) => Promise<string | null>;
  /** A per-change folder for files that stay out of the repos: `{env folder}` (default: `<dataDir>/openspec/env/<scope>/<change>`). */
  envFolder?: (scopeId: string, change: string) => string;
  /** Where the reporting checks write their documents (Code review one file per repo, E2E Validation `e2e.md`): `{review folder}` (default: `<dataDir>/openspec/reviews/<scope>/<change>`). */
  reviewFolder?: (scopeId: string, change: string) => string;
  /** Where the merged check's runs are recorded (default: `<dataDir>/openspec/checks/<scope>/<change>.json`). */
  checksFolder?: (scopeId: string, change: string) => string;
  /** When the code of a change last changed, per place (default: the target repos, else git in the scope's folder). */
  codeChanges?: (scope: Scope, root: string) => Promise<CodeReading[]>;
  /**
   * The change's code repos and branch (Phase 4.1). Without it the prompts name
   * the folder's own branch and the code checks read the scope's folder only.
   */
  repos?: Pick<TargetRepos, 'resolve' | 'prepare' | 'storeRemote' | 'needsRepos'>;
  /** Each change's own checkout of the specs repo (ADR-0074). Absent, every change is worked on in the workspace's folder. */
  homes?: Pick<ChangeHomes, 'rootOf' | 'names' | 'ensure' | 'discard'>;
  /** What the deleted sessions of a change cost, so its total does not drop when they are deleted. */
  removedCosts?: Pick<RemovedCosts, 'items'>;
}

/** The stages that read and write the code: they get the change's own worktree of each target repo, made when it is missing. */
const preparesRepos = (stage: StageDef): boolean => stage.name === 'Apply' || stageNeedsRepos(stage);
const CHANGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** How the repo resolution sees a change. */
export const changeRef = (root: string, files: ChangeFiles): ChangeRef => ({
  name: files.name,
  dir: path.join(root, ...files.path.split('/')),
});

/** A `CodeChange` with its time in ms, for the staleness rule. */
export type CodeReading = CodeChange & { ms: number | null };

interface QueuedChecks {
  scope: Scope;
  root: string;
  change: string;
  rest: string[];
  /** The run of the merged check these stages belong to, so its record knows when the last half finishes. */
  operation?: string;
}

/** `<dataDir>/openspec/checks/<scope>/<change>.json`: the runs of the merged check, oldest first. */
const defaultOperationsFile = (scopeId: string, change: string) =>
  path.join(paths.root(), 'openspec', 'checks', scopeId, `${change}.json`);

/** The `code` of the refusal the app answers with "Allow this workspace to open pull requests?". */
export const PULL_REQUESTS_OFF = 'pull-requests-off';

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const MAX_NOTES = 20_000;
const MAX_DESCRIPTION = 8_000;
export const WORKSPACE_MASTER_PRESET = 'workspace-master';
/** The project skill a Change Master session defaults to when its repo offers one. */
const CHANGE_MASTER_SKILL = 'openspec';

/** The change as the stage rules see it, from what its files say. */
export function toStageChange(files: ChangeFiles, schema: OpenSpecSchemaInfo, reviewOverride = false): StageChange {
  const artifacts = schema.artifacts.map((artifact) => artifact.id);
  const present = files.artifacts.filter((artifact) => artifact.present).map((artifact) => artifact.id);
  if (files.taskList && !present.includes('tasks')) present.push('tasks');
  const tasks = files.taskList?.total ? { done: files.taskList.done, total: files.taskList.total } : files.tasks;
  return {
    name: files.name,
    title: files.title,
    step: changeStep({ archived: files.archived, present, tasks, artifacts }),
    allDone: files.archived,
    tasks: tasks ?? null,
    review: files.review,
    reviewOverride,
    files: artifacts.map((id) => ({ id, present: present.includes(id) })),
    artifacts,
  };
}

const byNewest = (a: SessionSummary, b: SessionSummary) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);

export class StageRunner {
  #deps: RunnerDeps;
  /** Check runs, by the session of the check that runs now (in memory: an engine restart drops them). */
  #checkQueue = new Map<string, QueuedChecks>();
  /** The merged check's operations by `<scope>|<change>`, as last read or written (the file is the durable copy). */
  #operations = new Map<string, CheckOperation[]>();
  /**
   * Code reads still in flight, by repo dir and name: the change detail, the checks report, the report and the next
   * steps ask for the same repo within milliseconds of each other, and each read spawns git. The burst shares one
   * read; nothing is cached past the read itself, so a later ask always sees the repo as it is then.
   */
  #codeReads = new Map<string, Promise<CodeReading>>();
  #leads = new LeadLocks();

  constructor(deps: RunnerDeps) {
    this.#deps = deps;
  }

  /** The OpenSpec root that holds a change: its own checkout when it has one, else `root`. */
  rootOf(scope: Scope, root: string, change: unknown): string {
    return this.#deps.homes?.rootOf(scope, root, change) ?? root;
  }

  /** What a session of the change is created with, so it works in the change's own checkout. */
  #folder(scope: Scope, root: string): { cwd?: string } {
    return path.resolve(root) === path.resolve(scope.path) ? {} : { cwd: root };
  }

  /** Sessions tagged with a change (by its name, so they stay with it once archived), newest first. */
  changeSessions(scopeId: string, change: string): SessionSummary[] {
    return this.#deps.sessions.summaries(scopeId).filter((session) => session.openspec?.change === change).sort(byNewest);
  }

  #skills(cwd: string, scopeId?: string | null): SkillLike[] {
    return (this.#deps.skills ?? listSkills)(cwd, scopeId);
  }

  async #branch(cwd: string): Promise<string | null> {
    if (this.#deps.branch) return this.#deps.branch(cwd);
    return (await repoStatus(cwd).catch(() => null))?.branch ?? null;
  }

  async #load(scope: Scope, root: string, schema: OpenSpecSchemaInfo, id: unknown): Promise<{ files: ChangeFiles; change: StageChange; sessions: SessionSummary[]; override: boolean }> {
    const files = await changeDetail(root, schema, id);
    const override = this.#deps.state.get(scope.id).reviewOverrides.includes(files.name);
    return { files, change: toStageChange(files, schema, override), sessions: this.changeSessions(scope.id, files.name), override };
  }

  /** The change detail with its stage buttons, Next action, activity and sessions. */
  async detail(scope: Scope, root: string, schema: OpenSpecSchemaInfo, id: unknown): Promise<ChangeDetail> {
    root = this.rootOf(scope, root, id);
    const { files, change, sessions, override } = await this.#load(scope, root, schema, id);
    const stages = this.#deps.state.stages(scope.id);
    // Next puts the code checks that never ran or went out of date before Sync (and before Archive until Sync has run): read them once the tasks are done. The store's remote is read alongside it: both spawn git, neither needs the other.
    const [report, gate] = await Promise.all([
      change.step >= 4 && !change.allDone ? this.#checkReport(scope, root, files, change, sessions).catch(() => null) : null,
      this.#openPrGate(scope, root),
    ]);
    const view = stageView(change, sessions, stages, this.queuedChecks(scope.id, files.name), report?.checks);
    if (gate) {
      view.actions = view.actions.map((action) => (action.name === OPEN_PR && action.enabled ? { ...action, enabled: false, waitText: gate } : action));
    }
    // The code stages of a store change wait for the repos it touches to be picked (the Code row says which).
    const needs = this.#needsRepos(scope, files.name);
    if (needs) {
      const code = new Set(this.#deps.state.stages(scope.id).filter((item) => stageNeedsRepos(item)).map((item) => item.name));
      view.actions = view.actions.map((action) => (action.enabled && code.has(action.name) ? { ...action, enabled: false, waitText: needs } : action));
      // Next waits for the same thing as the stage it would start.
      if (view.next) view.next = nextOf(view.next, view.actions);
    }
    return {
      ...files,
      ...view,
      sessions,
      reviewOverride: override,
      cost: this.costOf(scope.id, files.name, stages),
      humanSummary: summaryState(root, files),
    };
  }

  /** What the change's sessions spent, archived and deleted ones included, per step and in total. */
  costOf(scopeId: string, change: string, stages?: StageDef[]): ChangeCost {
    const all = this.#deps.sessions.summaries(scopeId);
    return creditsByStep([...changeCostSessions(all, change), ...(this.#deps.removedCosts?.items(scopeId, change) ?? [])], (item) => item.stage, stages);
  }

  /** Why Open PR cannot start in this folder (no git, no GitHub remote), or null. */
  async #openPrGate(scope: Scope, root: string): Promise<string | null> {
    if (!this.#deps.repos) return null;
    return openPrGate(await this.#deps.repos.storeRemote(scope, root));
  }

  /** Why the change's code stages cannot start (no repos picked), or null. */
  #needsRepos(scope: Scope, change: string | null): string | null {
    if (!this.#deps.repos || !change) return null;
    return this.#deps.repos.needsRepos(scope, change);
  }

  /** The change's repos, without pull requests (they are not needed to start or check anything). */
  async #repos(scope: Scope, root: string, files: ChangeFiles): Promise<ChangeRepos | null> {
    return this.#deps.repos ? this.#deps.repos.resolve(scope, root, changeRef(root, files), { prs: false }) : null;
  }

  /** The folder `{env folder}` stands for. */
  envFolder(scopeId: string, change: string): string {
    return this.#deps.envFolder ? this.#deps.envFolder(scopeId, change) : path.join(paths.root(), 'openspec', 'env', scopeId, change);
  }

  /** The folder `{review folder}` stands for: the review and E2E Validation documents (Phase 5.5). */
  reviewFolder(scopeId: string, change: string): string {
    return this.#deps.reviewFolder ? this.#deps.reviewFolder(scopeId, change) : path.join(paths.root(), 'openspec', 'reviews', scopeId, change);
  }

  /**
   * The stage a name stands for. The merged check is not a stage: its prompt is the one of its first half
   * (Code quality), which a start of the merged check sends, and the second half then follows by itself.
   */
  #stage(scope: Scope, name: string): StageDef {
    const stages = this.#deps.state.stages(scope.id);
    name = canonicalCheckName(name);
    const pair = name === MERGED_CHECK ? mergedPair(stages) : null;
    const stage = stageByName(pair ? pair[0] : name, stages);
    if (!stage || stage.hidden) throw fail(`Unknown stage: ${name}`, 404);
    return stage;
  }

  /** Why the stage cannot start now (409 text), or null. `coordinated`: an agent asked, so `coordinationGate` applies. */
  refusal(stage: StageDef, change: StageChange, sessions: SessionSummary[], coordinated = false, scope: Scope | null = null): string | null {
    if (change.allDone) return 'The change is archived.';
    const runs = stageRuns(sessions.filter((session) => !session.archivedAt).map((session) => ({
      sessionId: session.id,
      stage: session.openspec?.stage ?? null,
      kind: session.state,
    })));
    // Checks waiting in a one-by-one run count as busy: the queue will start them.
    const queued = scope && change.name ? this.queuedChecks(scope.id, change.name) : [];
    const busyNames = new Set([...runs.keys(), ...queued]);
    const checks = checkNames(scope ? this.#deps.state.stages(scope.id) : [stage]);
    if (actionClashes(stage.name, busyNames, checks)) {
      return runs.has(stage.name)
        ? `${stage.name} is already running for this change. Wait for it, or open its session.`
        : queued.includes(stage.name)
          ? `${stage.name} is already queued: it starts when the check before it finishes.`
          : `${stage.name} ${clashText(stage.name, busyNames, checks)}.`;
    }
    if (coordinated) {
      const gate = coordinationGate(stage.name, change, [stage]);
      return gate ? `${stage.name} cannot start yet: ${gate}.` : null;
    }
    if (!actionEnabled(stage.name, change, false, [stage])) return `${stage.name} cannot start yet: ${actionWaitText(stage.name, change, [stage])}.`;
    // A store change works in the repos it was given: without one, no code stage has anywhere to go.
    const needs = scope && stageNeedsRepos(stage) ? this.#needsRepos(scope, change.name ?? null) : null;
    return needs ? `${stage.name} cannot start yet: ${needs}` : null;
  }

  async #compose(scope: Scope, stage: StageDef, change: StageChange, sessions: SessionSummary[], input: StageStartInput, files: ChangeFiles, repos: ChangeRepos | null = null, root = scope.path, readings: CodeReading[] | null = null): Promise<StagePreview> {
    const saved = this.#deps.state.get(scope.id);
    const skills = this.#skills(scope.path, scope.id);
    const choice = typeof input.skill === 'string' ? input.skill : this.#deps.state.skills()[stage.name];
    const resolved = resolveStageSkill(stage, skills, choice);
    const folderBranch = stage.branch ? (repos ? repos.store.current : await this.#branch(root)) : null;
    const vars = stageVariables({
      change,
      name: change.name ?? '',
      title: change.title,
      skill: resolved.skill,
      // With target repos the branch is the change's own (clarify.md); the folder may be on another one.
      branch: repos && stage.branch ? repos.branch : folderBranch,
      folderBranch: repos ? (folderBranch ?? null) : undefined,
      targetRepos: repos ? describeTargets(repos, root) : null,
      store: scope.openspec?.storeId ?? scope.label,
      envFolder: this.envFolder(scope.id, change.name ?? ''),
      reviewFolder: this.reviewFolder(scope.id, change.name ?? ''),
    });
    vars['summary sources'] = summaryState(root, files).sourceHash;
    const template = this.#deps.state.templates()[stage.name] ?? null;
    const picked = !!resolved.skill;
    const earlier = sessions.filter((session) => !session.archivedAt && session.openspec?.stage === stage.name).length;
    const followUp = stageFollowUp(stage.name, change, earlier);
    // A check says which code it starts on: the commit and what is not committed (and a review is asked to write it down).
    const state = stage.check ? (readings ?? await this.codeReadings(scope, root, files).catch(() => [])).map(toCodeState) : [];
    const stateNote = codeStateNote(stage.name, state);
    const withState = (text: string) => (stateNote ? `${text}\n\n${stateNote}` : text);
    const fullPrompt = withState(composeStagePrompt(stage, { template, skill: resolved.skill, vars, picked, asks: !this.#deps.headless }));
    const prompt = followUp && input.followUp !== false ? withState(composeFollowUpPrompt(stage, { skill: resolved.skill, vars, followUp, picked })) : fullPrompt;
    const settings = this.#deps.settings.get();
    const backend = settings.backend ?? 'openrouter';
    const defaults = stageDefaults(stage.name, normalizeStageDefaults(stageDefaultsFor(settings, backend)), [stage]);
    // Every stage (Local env and K8s env included) runs on its own choice, then its tier default; the Settings
    // stage table shows exactly this. `runbookGenerator` is not consulted here: it belongs to the workspace Run and the
    // "Regenerate with AI" drafts, which are not stage sessions.
    const picks = stageChoice(stage.name, stageSettingsFor(settings, backend), scopeStageSettingsFor(saved, backend));
    // A session has one context kind: Copilot a tier, PI a token limit. The other one is dropped, not an error.
    const copilot = backend === 'copilot';
    const contextTier = copilot ? (input.contextTier ?? picks.contextTier) : undefined;
    const contextLimit = copilot ? undefined : (input.contextLimit !== undefined ? input.contextLimit : picks.contextLimit);
    let refusal = this.refusal(stage, change, sessions, false, scope);
    if (!refusal && stage.name === OPEN_PR) {
      const gate = await this.#openPrGate(scope, root);
      if (gate) refusal = `${OPEN_PR} cannot start yet: ${gate}.`;
    }
    return {
      change: change.name ?? '',
      stage: stage.name,
      prompt,
      fullPrompt,
      followUp,
      skill: resolved.skill?.name ?? null,
      skillMatchedBy: resolved.matchedBy,
      skillOptions: stageSkillCandidates(skills).map((skill) => skill.name).sort((a, b) => a.localeCompare(b)),
      presetId: input.presetId || picks.presetId || defaults.presetId || 'default',
      model: input.model || picks.model || defaults.model,
      thinking: input.thinking || picks.thinking || defaults.thinking,
      ...(contextTier !== undefined ? { contextTier } : {}),
      ...(contextLimit !== undefined ? { contextLimit } : {}),
      tier: defaults.tier,
      enabled: !refusal,
      waitText: refusal,
    };
  }

  /** What starting the stage would send, for the start dialog. */
  async preview(scope: Scope, root: string, schema: OpenSpecSchemaInfo, id: unknown, stageName: string, input: StageStartInput = {}): Promise<StagePreview> {
    root = this.rootOf(scope, root, id);
    const stage = this.#stage(scope, stageName);
    const { files, change, sessions } = await this.#load(scope, root, schema, id);
    const plan = await this.#compose(scope, stage, change, sessions, input, files, stage.branch ? await this.#repos(scope, root, files) : null, root);
    // The start appends the notes to the prompt; the draft shows them there already, so what is sent is what was read.
    const notes = typeof input.notes === 'string' ? input.notes.trim().slice(0, MAX_NOTES) : '';
    return notes ? { ...plan, prompt: `${plan.prompt}\n\n${notes}`, fullPrompt: `${plan.fullPrompt}\n\n${notes}` } : plan;
  }

  /** Starts a stage session, or throws 409 with the reason it cannot start. */
  async start(
    scope: Scope,
    root: string,
    schema: OpenSpecSchemaInfo,
    id: unknown,
    stageName: string,
    input: StageStartInput & {
      launchedBy?: string | null;
      coordinated?: boolean;
      /**
       * Start on the user's own defaults from Settings: the stage tier, the saved stage choices and the
       * request's model, effort and context are left out, so the session host falls back exactly as it
       * does for a new session (default model, then last used; effort; context size). The preset stays.
       */
      userDefaults?: boolean;
    } = {},
  ): Promise<SessionSummary> {
    root = this.rootOf(scope, root, id);
    stageName = canonicalCheckName(stageName);
    if (stageName === MERGED_CHECK && mergedPair(this.#deps.state.stages(scope.id))) {
      // Not a stage: it starts as the strip starts it (quality, then the review queued), with the edited first prompt.
      const { launchedBy, coordinated, userDefaults, ...first } = input;
      const result = await this.runChecks(scope, root, schema, id, { names: [MERGED_CHECK] }, first);
      if (!result.started[0]) throw fail(result.refused[0]?.reason ?? `${MERGED_CHECK} could not start`, 409);
      return result.started[0];
    }
    const stage = this.#stage(scope, stageName);
    const { files, change, sessions } = await this.#load(scope, root, schema, id);
    const refusal = this.refusal(stage, change, sessions, input.coordinated === true, scope);
    if (refusal) throw fail(refusal, 409);
    const gate = stage.name === OPEN_PR ? await this.#openPrGate(scope, root) : null;
    if (gate) throw fail(`${OPEN_PR} cannot start yet: ${gate}.`, 409);
    // Known before the first step, not at the last one: the stage would push and then be refused its pull request.
    if (stage.name === OPEN_PR && cliToolMode(this.#deps.settings.get().cliTools, 'gh', scope.id) !== 'read-write') {
      throw Object.assign(fail('This workspace is not allowed to open pull requests.', 409), { code: PULL_REQUESTS_OFF });
    }
    let repos = stage.branch ? await this.#repos(scope, root, files) : null;
    // A code stage works in the change's own worktrees of the repos: missing ones are made on the way (a failure is named in the prompt).
    if (repos?.missing && preparesRepos(stage) && this.#deps.repos) {
      repos = (await this.#deps.repos.prepare(scope, root, changeRef(root, files)).catch(() => null))?.repos ?? repos;
    }
    // Read once: what the prompt says and what is kept with the run are the same state.
    const readings = stage.check ? await this.codeReadings(scope, root, files).catch(() => []) : null;
    const plan = await this.#compose(scope, stage, change, sessions, input, files, repos, root, readings);
    const notes = typeof input.notes === 'string' ? input.notes.trim().slice(0, MAX_NOTES) : '';
    const base = typeof input.prompt === 'string' && input.prompt.trim() ? input.prompt.trim() : plan.prompt;
    const prompt = notes ? `${base}\n\n${notes}` : base;
    const env = this.envFolder(scope.id, plan.change);
    if (prompt.includes(env)) fs.mkdirSync(env, { recursive: true });
    const reviews = this.reviewFolder(scope.id, plan.change);
    // Every stage follows one rule: a new run replaces the finished runs of the same stage of the same change, which
    // leave the rail once the new one exists. Nothing is archived for merely finishing, the newest run is always kept,
    // and a run that is working or waits for the user is never touched (it refuses this start instead). Computed before
    // the new session exists, so it can never include it.
    // A run that names its subject (an env link job) only replaces an older run of the same stage and subject.
    const subject = typeof input.subject === 'string' ? input.subject.replace(/\s+/g, ' ').trim().slice(0, 80).trim() : '';
    const replaced = this.#deps.archive
      ? supersededSessions(this.#deps.sessions.summaries().filter((session) => session.scopeId === scope.id), plan.change, [stage.name], subject)
      : [];
    const writesReviews = prompt.includes(reviews);
    if (writesReviews) fs.mkdirSync(reviews, { recursive: true });
    const created = await this.#deps.sessions.create({
      scope,
      ...this.#folder(scope, root),
      kind: 'work',
      prompt,
      ...(input.sessionId ? { id: input.sessionId } : {}),
      presetId: plan.presetId,
      ...(input.userDefaults === true ? {} : {
        model: plan.model,
        thinking: plan.thinking,
        ...(plan.contextTier !== undefined ? { contextTier: plan.contextTier } : {}),
        ...(plan.contextLimit !== undefined ? { contextLimit: plan.contextLimit, softContext: stage.name === LOCAL_ENV_STAGE || stage.name === K8S_ENV_STAGE } : {}),
      }),
      skills: plan.skill ? [plan.skill] : [],
      openspec: { change: plan.change, stage: stage.name, ...(subject ? { subject } : {}) },
      // A check started from the UI is reported to the change's master when it ends, as if the master had launched it.
      launchedBy: input.launchedBy ?? (stage.check ? this.changeMasterOf(scope.id, plan.change)?.id ?? null : null),
      ...(stage.mcp?.length ? { mcp: stage.mcp } : {}),
    });
    for (const id of replaced) this.#deps.archive?.(id, true, 'system:stage-superseded');
    if (readings) writeRun(reviews, { sessionId: created.summary.id, stage: stage.name, startedAt: created.summary.createdAt, code: readings.map(toCodeState) });
    return created.summary;
  }

  /** What the user or an agent should know about the code a check run started on (uncommitted work), or null. */
  runWarning(scopeId: string, change: string, sessionId: string): string | null {
    const run = readRuns(this.reviewFolder(scopeId, change)).find((item) => item.sessionId === sessionId);
    return run ? dirtyWarning(run.stage, run.code) : null;
  }

  // ---------- the Change Master ----------

  /** The change's master sessions, archived or not, oldest first. */
  #changeMasters(scopeId: string, change: string): SessionSummary[] {
    return this.changeSessions(scopeId, change)
      .filter((session) => leadRole(session) === 'change master')
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }

  /** The Change Master of a change that is not archived, or null. */
  changeMasterOf(scopeId: string, change: string): SessionSummary | null {
    return this.#changeMasters(scopeId, change).find((session) => !session.archivedAt) ?? null;
  }

  /** The first enabled `openspec` skill the workspace offers, or null when it has none (or the workspace turned it off). */
  #changeMasterSkill(scope: Scope, root: string): string | null {
    const found = this.#skills(root, scope.id).find((skill) => skill.name.toLowerCase() === CHANGE_MASTER_SKILL);
    return found && !found.disabled ? found.name : null;
  }

  /** The skills a new Change Master starts with: the preset's own, plus the repo's `openspec` skill when it exists. */
  #changeMasterSkills(scope: Scope, root: string): string[] {
    const preset = this.#deps.presetSkills?.(WORKSPACE_MASTER_PRESET, root, scope.id) ?? getAgent(WORKSPACE_MASTER_PRESET, root, scope.id).skills ?? [];
    const skill = this.#changeMasterSkill(scope, root);
    return [...new Set([...preset, ...(skill ? [skill] : [])])];
  }

  /**
   * One change's Change Master: the existing one (the oldest; an archived one is restored, since a Change Master is
   * never deleted or archived — ADR-0023), or a new idle session on the `Workspace Master` preset tagged
   * `{ change, stage: null }`, or with a prompt to start on. Its instruction comes from the prompt contributor. One per
   * change, so two callers at once get the same session. A new Change Master is pre-selected the workspace's `openspec`
   * skill when the repo offers it; an existing one that has no skills yet gets the same default when it is opened, while
   * one that already carries skills is left alone (a pick or a removal is never overridden).
   */
  async #ensureChangeMaster(scope: Scope, root: string, name: string, prompt?: string): Promise<{ session: SessionSummary; created: boolean }> {
    const defaults = this.#changeMasterSkills(scope, root);
    const opened = await this.#leads.ensure(
      `change-master:${scope.id}:${name}`,
      () => {
        const masters = this.#changeMasters(scope.id, name);
        const found = masters.find((session) => !session.archivedAt) ?? masters[0] ?? null;
        if (found?.archivedAt) {
          this.#deps.archive?.(found.id, false, 'system:reconcile');
          return this.#changeMasters(scope.id, name)[0] ?? found;
        }
        return found;
      },
      async () => (await this.#deps.sessions.create({
        scope,
        ...this.#folder(scope, this.rootOf(scope, root, name)),
        title: `Change Master · ${name}`,
        kind: 'workspace-master',
        presetId: WORKSPACE_MASTER_PRESET,
        prompt,
        skills: defaults,
        openspec: { change: name, stage: null },
        // The Change Master is the session that turns a Jira key into a change: it reads the
        // issue itself. Other stages ask for the server only when a preset or stage lists it.
        mcp: [JIRA_SERVER_NAME],
      })).summary,
    );
    if (opened.created || (opened.session.skills ?? []).length > 0 || defaults.length === 0 || !this.#deps.configure) return opened;
    const updated = await this.#deps.configure(opened.session.id, { skills: defaults });
    return { session: updated ?? { ...opened.session, skills: defaults }, created: false };
  }

  /**
   * Opens the change's Change Master, creating one when the change has none. An archived change has one too (ADR-0024):
   * it is an ordinary empty Change Master, and the change's stages stay closed to it.
   */
  async changeMaster(scope: Scope, root: string, schema: OpenSpecSchemaInfo, id: unknown, input: { prompt?: unknown } = {}): Promise<{ session: SessionSummary; created: boolean }> {
    // The change may have just been renamed: its sessions move first, so this does not open a second Change Master.
    const names = this.#deps.homes?.names(scope, root) ?? changeNames(root);
    await this.reconcileChangeMasters(scope, root, new Set(names.active), new Set(names.archived));
    const files = await changeDetail(this.rootOf(scope, root, id), schema, id);
    const prompt = typeof input.prompt === 'string' && input.prompt.trim() ? input.prompt.trim().slice(0, MAX_NOTES) : undefined;
    return this.#ensureChangeMaster(scope, root, files.name, prompt);
  }

  /**
   * Keeps every Change Master: a Change Master is never deleted or archived (ADR-0023), even when its change is archived
   * or its folder is gone, and one already archived (from before that rule) is restored when the folder is reconciled.
   * An archived change that still has sessions in this scope gets an empty Change Master when it has none yet
   * (ADR-0024): the change the user worked on keeps its place in the rail, and the reconcile is idempotent. Archived
   * changes with no sessions get none, so a store's old archive does not fill the rail with empty Change Masters. When
   * several exist for one change, the oldest is the one changeMaster opens, so the history stays with it.
   */
  async reconcileChangeMasters(
    scope: Scope,
    root: string,
    active: ReadonlySet<string>,
    archived: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    this.#followRenames(scope.id, active, archived);
    const all = this.#deps.sessions.summaries(scope.id);
    if (this.#deps.archive) {
      for (const session of all) {
        if (leadRole(session) === 'change master' && session.archivedAt) this.#deps.archive(session.id, false, 'system:reconcile');
      }
    }
    if (!archived.size) return;
    const after = this.#deps.archive ? this.#deps.sessions.summaries(scope.id) : all;
    for (const name of archived) {
      if (after.some((session) => leadRole(session) === 'change master' && session.openspec?.change === name)) continue;
      // Only a change someone actually worked on (its sessions are still in this scope) gets a Change Master.
      if (!after.some((session) => session.scopeId === scope.id && !leadRole(session) && session.openspec?.change === name)) continue;
      try {
        await this.#ensureChangeMaster(scope, root, name);
      } catch (error) {
        // A backend that cannot start a session yet (no model or key) must not break the overview: the next reconcile retries.
        console.warn(`[openspec] could not create the Change Master of archived change ${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /**
   * Sessions follow a renamed change folder. A change whose folder vanished (it is neither active nor archived) while
   * it had a Change Master, and a change that has no work yet, are the two halves of a rename: the sessions move to the
   * new name. A Change Master opened meanwhile for the new name is never deleted or archived (ADR-0023); the oldest one, with the
   * history, is the one the change opens.
   */
  /** The change names each folder had when it was last read, to tell a change that appeared from one that was always there. */
  readonly #knownChanges = new Map<string, Set<string>>();

  #followRenames(scopeId: string, active: ReadonlySet<string>, archived: ReadonlySet<string>): void {
    if (!this.#deps.rebind) return;
    const before = this.#knownChanges.get(scopeId);
    this.#knownChanges.set(scopeId, new Set([...active, ...archived]));
    const all = this.#deps.sessions.summaries(scopeId).filter((session) => session.openspec?.change);
    const gone = [...new Set(all
      .filter((session) => leadRole(session) === 'change master' && !active.has(session.openspec!.change) && !archived.has(session.openspec!.change))
      .map((session) => session.openspec!.change))];
    if (!gone.length) return;
    const empty = (session: SessionSummary) => leadRole(session) === 'change master' && !session.lastTurnEndedAt && session.state !== 'running';
    const fresh = [...active].filter((name) => all.filter((session) => session.openspec!.change === name).every(empty));
    // Only changes the folder did not have the last time it was read count as new; before that is known, a name has to extend the other.
    const appeared = before ? fresh.filter((name) => !before.has(name)) : fresh;
    for (const { from, to } of pairRenames(gone, appeared, !!before)) this.#deps.rebind(scopeId, from, to);
  }

  // ---------- code checks ----------

  /**
   * When the code last changed, per place: each target repo that has a
   * checkout for the change, and the store itself when it is a target or no
   * target repo is checked out yet (the single-repo case needs no set-up).
   */
  async #codeChanges(scope: Scope, root: string, files: ChangeFiles): Promise<CodeReading[]> {
    return this.codeReadings(scope, root, files);
  }

  /** When the code of a change last changed, per place (public for the review documents of Phase 5.5). */
  async codeReadings(scope: Scope, root: string, files: ChangeFiles): Promise<CodeReading[]> {
    if (this.#deps.codeChanges) return this.#deps.codeChanges(scope, root);
    const own = scope.label || root;
    const repos = await this.#repos(scope, root, files);
    if (!repos) return [await this.#readCode(root, own)];
    const places = repos.repos
      .filter((target) => target.dir && target.state === 'ready')
      .map((target) => ({ dir: target.dir!, name: target.self ? own : (target.repo ?? target.name) }));
    if (!places.some((place) => place.dir === root) && !repos.repos.some((target) => !target.self && target.state === 'ready')) places.unshift({ dir: root, name: own });
    return Promise.all(places.map((place) => this.#readCode(place.dir, place.name)));
  }

  /** `readCodeChange`, sharing a read already in flight for the same repo (see `#codeReads`). */
  #readCode(dir: string, name: string): Promise<CodeReading> {
    const key = `${dir}\n${name}`;
    const inFlight = this.#codeReads.get(key);
    if (inFlight) return inFlight;
    const read = readCodeChange(dir, name).finally(() => {
      if (this.#codeReads.get(key) === read) this.#codeReads.delete(key);
    });
    this.#codeReads.set(key, read);
    return read;
  }

  /** Which checks never ran, are fresh or are out of date, and the order the user saved. */
  async checks(scope: Scope, root: string, schema: OpenSpecSchemaInfo, id: unknown): Promise<ChecksReport> {
    root = this.rootOf(scope, root, id);
    const { files, change, sessions } = await this.#load(scope, root, schema, id);
    return this.#checkReport(scope, root, files, change, sessions);
  }

  async #checkReport(scope: Scope, root: string, files: ChangeFiles, change: StageChange, sessions: SessionSummary[]): Promise<ChecksReport> {
    const saved = this.#deps.state.get(scope.id);
    const stages = this.#deps.state.stages(scope.id);
    const names = checkNames(stages);
    const code = change.step >= 3 && !change.allDone ? await this.#codeChanges(scope, root, files) : [];
    const changes = code.filter((place) => place.ms).map((place) => ({ name: place.name, changedAt: place.ms! }));
    const queued = this.queuedChecks(scope.id, files.name);
    return {
      change: files.name,
      checks: checkStates(change, sessions, changes, saved.checkOrder, names, stages, queued, this.operationsOf(scope.id, files.name)),
      order: orderChecks(saved.checkOrder, names),
      code: code.map((place) => ({
        name: place.name, changedAt: place.changedAt, what: place.what, error: place.error,
        branch: place.branch ?? null, commit: place.commit ?? null, dirty: place.dirty ?? 0, dirtyFiles: place.dirtyFiles ?? [],
      })),
      queued,
    };
  }

  /** Checks that wait for the one before them, in start order. */
  queuedChecks(scopeId: string, change: string): string[] {
    return [...this.#checkQueue.values()].filter((entry) => entry.scope.id === scopeId && entry.change === change).flatMap((entry) => entry.rest);
  }

  /** The merged check's operations of a change, oldest first: read from its file once, kept in step from then on. */
  operationsOf(scopeId: string, change: string): CheckOperation[] {
    const key = `${scopeId}|${change}`;
    const known = this.#operations.get(key);
    if (known) return known;
    let read: CheckOperation[] = [];
    try {
      const raw = JSON.parse(fs.readFileSync(this.#operationsFile(scopeId, change), 'utf8')) as { operations?: CheckOperation[] };
      if (Array.isArray(raw.operations)) read = raw.operations.filter((item) => !!item && typeof item.id === 'string');
    } catch {
      read = [];
    }
    this.#operations.set(key, read);
    return read;
  }

  #writeOperations(scopeId: string, change: string, operations: CheckOperation[]): void {
    this.#operations.set(`${scopeId}|${change}`, operations);
    const file = this.#operationsFile(scopeId, change);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ operations }, null, 2));
    } catch {
      // A read-only data folder must not stop a check from running: the record is a convenience for the strip.
    }
  }

  #operationsFile(scopeId: string, change: string): string {
    return (this.#deps.checksFolder ?? defaultOperationsFile)(scopeId, change);
  }

  /** Appends a started operation (bounded, so a long-lived change does not grow without end). */
  #openOperation(scopeId: string, change: string, stages: string[]): CheckOperation {
    const operation: CheckOperation = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, startedAt: new Date().toISOString(), endedAt: null, stages, done: [] };
    const kept = [...this.operationsOf(scopeId, change), operation].slice(-20);
    this.#writeOperations(scopeId, change, kept);
    return operation;
  }

  /** Marks one half of an operation done; the last half ends it, which is the code state its review is judged against. */
  #advanceOperation(scopeId: string, change: string, id: string, stage: string): void {
    const operations = this.operationsOf(scopeId, change);
    const current = operations.find((item) => item.id === id);
    // Another check queued beside the pair ends its own session against the same entry: it is no half of the operation,
    // and a finished operation's end (the code state the review is judged against) is never moved by a later check.
    if (!current || current.endedAt || !current.stages.includes(stage)) return;
    current.done = current.done.includes(stage) ? current.done : [...current.done, stage];
    if (current.stages.every((name) => current.done.includes(name))) current.endedAt = new Date().toISOString();
    this.#writeOperations(scopeId, change, operations);
  }

  /**
   * Puts this change's finished check sessions of `stages` away before a new run starts: the rail keeps one operation per
   * change, not one session per run. A session that is running or waiting for the user is left alone (the strip queues
   * behind it). Reversible: the same archived kind the rail's Archive uses, transcript kept.
   */
  #archiveSuperseded(scopeId: string, change: string, stages: string[], subject = ''): string[] {
    if (!this.#deps.archive) return [];
    const sessions = this.#deps.sessions.summaries().filter((session) => session.scopeId === scopeId);
    const ids = supersededSessions(sessions, change, stages, subject);
    for (const id of ids) this.#deps.archive(id, true, 'system:stage-superseded');
    return ids;
  }

  /** Starts the first of `names` that can start; the rest of them stay in `rest`. */
  async #startFirst(scope: Scope, root: string, change: string, names: string[], result: ChecksRunResult, input: StageStartInput = {}): Promise<{ session: SessionSummary; rest: string[] } | null> {
    for (let index = 0; index < names.length; index += 1) {
      const name = names[index]!;
      try {
        // The edited prompt, notes and choices are for the first check only: a refusal never hands them to the next one.
        const session = await this.start(scope, root, readSchema(root), change, name, index === 0 ? input : {});
        result.started.push(session);
        return { session, rest: names.slice(index + 1) };
      } catch (error) {
        result.refused.push({ name, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    return null;
  }

  /**
   * Starts the chosen checks one after another: the first now, each next one
   * when the one before it finished (see `checkFinished`). Checks never run
   * side by side, as one can change the code another one is reading. Names
   * are taken in the saved order; unknown ones are refused.
   */
  async runChecks(scope: Scope, root: string, schema: OpenSpecSchemaInfo, id: unknown, input: { names?: unknown }, first: StageStartInput = {}): Promise<ChecksRunResult> {
    root = this.rootOf(scope, root, id);
    const files = await changeDetail(root, schema, id);
    const wanted = Array.isArray(input.names) ? input.names.filter((name): name is string => typeof name === 'string').map(canonicalCheckName) : [];
    const result: ChecksRunResult = { started: [], queued: [], refused: [] };
    const stages = this.#deps.state.stages(scope.id);
    const checks = checkNames(stages);
    const pair = mergedPair(stages);
    // The strip offers the merged check; the engine runs it as its two stages, quality first, beside any other check.
    const canMerge = !!pair && checks.includes(pair[0]) && checks.includes(pair[1]);
    const merged = canMerge && wanted.includes(MERGED_CHECK);
    for (const name of wanted) {
      if (name === MERGED_CHECK && canMerge) continue;
      if (!checks.includes(name)) result.refused.push({ name, reason: `${name} is not a code check` });
    }
    const names = checksToStart(this.#deps.state.get(scope.id).checkOrder, wanted, checks, stages);
    if (!names.length) {
      if (!result.refused.length) throw fail('Pick at least one check');
      return result;
    }
    // A new run supersedes the change's finished check sessions (both halves of the previous operation).
    this.#archiveSuperseded(scope.id, files.name, names);
    const operation = merged ? this.#openOperation(scope.id, files.name, [...pair!]) : null;
    const started = await this.#startFirst(scope, root, files.name, names, result, first);
    if (started && started.rest.length) {
      this.#checkQueue.set(started.session.id, { scope, root, change: files.name, rest: started.rest, ...(operation ? { operation: operation.id } : {}) });
      result.queued = started.rest;
    }
    return result;
  }

  /**
   * A session ended its turn: when it heads a check run, start the
   * next check (`ok`), or drop the rest (it failed or was stopped). Returns
   * the change when something changed, so the caller can tell the UI.
   */
  async checkFinished(sessionId: string, ok: boolean): Promise<{ scopeId: string; change: string; started: SessionSummary | null; dropped: string[] } | null> {
    const entry = this.#checkQueue.get(sessionId);
    if (!entry) return null;
    this.#checkQueue.delete(sessionId);
    // The half that just ended advances its operation: the first half finishing is what starts the second, and the last
    // one ends the operation, whose end is the code state its review is judged against. A half that failed or was
    // stopped is not done: it leaves the operation as it stands and closes it below.
    const endedStage = this.summaryOf(sessionId)?.openspec?.stage;
    if (!ok) {
      // The first half failing or being stopped ends the operation: the second half never starts.
      if (entry.operation) this.#closeOperation(entry.scope.id, entry.change, entry.operation);
      return { scopeId: entry.scope.id, change: entry.change, started: null, dropped: entry.rest };
    }
    if (entry.operation && endedStage) this.#advanceOperation(entry.scope.id, entry.change, entry.operation, endedStage);
    const result: ChecksRunResult = { started: [], queued: [], refused: [] };
    const next = await this.#startFirst(entry.scope, entry.root, entry.change, entry.rest, result);
    if (next && next.rest.length) this.#checkQueue.set(next.session.id, { ...entry, rest: next.rest });
    else if (next && entry.operation) {
      // The last half of an operation: keep its entry so its own end can close the operation.
      this.#checkQueue.set(next.session.id, { ...entry, rest: [], operation: entry.operation });
    } else if (entry.operation && !next) this.#closeOperation(entry.scope.id, entry.change, entry.operation);
    return { scopeId: entry.scope.id, change: entry.change, started: next?.session ?? null, dropped: next ? [] : result.refused.map((item) => item.name) };
  }

  /** A session's record, for the stage of the check half that just ended. */
  private summaryOf(sessionId: string): SessionSummary | null {
    return this.#deps.sessions.summaries().find((session) => session.id === sessionId) ?? null;
  }

  /** Ends an operation whose last half could not start at all (the rest was refused): it is over either way. */
  #closeOperation(scopeId: string, change: string, id: string): void {
    const operations = this.operationsOf(scopeId, change);
    const current = operations.find((item) => item.id === id);
    if (!current || current.endedAt) return;
    current.endedAt = new Date().toISOString();
    this.#writeOperations(scopeId, change, operations);
  }

  /**
   * Creates the change folder: the id as given, else derived from `description`
   * (`prefix` in front of it, e.g. a Jira key), with a numeric suffix when taken.
   * It is written in the change's own checkout of the specs repo when it can have one.
   */
  async createChange(scope: Scope, root: string, input: { description: string; id?: string; prefix?: string }): Promise<string> {
    const schemaName = scope.openspec?.schema ?? null;
    const create = async (name: string): Promise<string> => {
      const homes = this.#deps.homes;
      // The name is checked against every change first, so a taken or invalid one never costs a checkout.
      const taken = homes?.names(scope, root);
      const home = homes && taken && CHANGE_NAME.test(name) && ![...taken.active, ...taken.archived].includes(name)
        ? await homes.ensure(scope, root, name) : this.rootOf(scope, root, name);
      try {
        return await createChangeFolder(home, name, schemaName);
      } catch (error) {
        if (home !== root && taken && ![...taken.active, ...taken.archived].includes(name)) await homes!.discard(scope, name);
        throw error;
      }
    };
    if (input.id) return create(input.id);
    const slug = changeIdFrom(input.description);
    const base = input.prefix ? `${input.prefix}-${slug}`.slice(0, 60).replace(/-+$/, '') : slug;
    for (let n = 1; n < 50; n += 1) {
      const candidate = n === 1 ? base : `${base}-${n}`;
      if (this.changeSessions(scope.id, candidate).length) continue;
      try {
        return await create(candidate);
      } catch (error) {
        if ((error as { status?: number }).status !== 409) throw error;
      }
    }
    throw fail('Could not find a free name for the change');
  }

  /**
   * "New change": creates the change folder (id from the description unless
   * given) and starts Propose with the user's description.
   */
  async newChange(scope: Scope, root: string, schema: OpenSpecSchemaInfo, input: { description?: unknown; id?: unknown } & StageStartInput): Promise<{ change: string; session: SessionSummary }> {
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    if (!description) throw fail('Describe the change first');
    if (description.length > MAX_DESCRIPTION) throw fail('The description is too long');
    const given = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : '';
    const change = await this.createChange(scope, root, { description, id: given || undefined });
    const notes = [`What the change is about, in my words:\n${description}`, typeof input.notes === 'string' ? input.notes.trim() : ''].filter(Boolean).join('\n\n');
    try {
      const session = await this.start(scope, root, schema, change, 'Propose', { ...input, notes });
      return { change, session };
    } catch (error) {
      // No session could start (no model, say): do not leave an empty change behind.
      await removeEmptyChange(this.rootOf(scope, root, change), change);
      await this.#deps.homes?.discard(scope, change);
      throw error;
    }
  }
}
