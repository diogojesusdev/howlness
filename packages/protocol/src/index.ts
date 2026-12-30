import type { DesktopHeadlessBridge } from './headless-desktop.js';
/**
 * Wire protocol between the howlness engine and the desktop UI.
 * Plain TypeScript types — no runtime dependencies.
 */

import type { DeepSeekKeyProblem, OpenRouterKeyProblem } from './keys.js';
import type { ApproachPatternId } from './orchestrationPatterns.js';
import type { SentQuote } from './refs.js';

export type ScopeKind = 'repo' | 'folder';

/**
 * Which agent backend runs a session. OpenRouter and DeepSeek both run in-process on PI; DeepSeek is billed and
 * authenticated directly instead of through OpenRouter. The Copilot backend drives the locally installed GitHub
 * Copilot CLI over ACP.
 */
export type BackendId = 'openrouter' | 'deepseek' | 'copilot';

/** What a backend can do, so the UI never offers a control that cannot work. */
export interface BackendCapabilities {
  /** Inject text into a turn that is already running. */
  steering: boolean;
  /** The agent can ask the user through choice cards inside a turn. */
  questions: boolean;
  /** The agent can maintain the visible goal/todo plan. */
  plan: boolean;
  /** The agent can publish artifacts (reports, plans, specs) to the session's Artifacts tab. */
  artifacts: boolean;
  /** Sub-agents are drawn as their own cards. */
  subagents: boolean;
  /** Skills picked for the session reach the model. */
  skills: boolean;
  /** Tool calls can be blocked until the user approves them. */
  approvals: boolean;
  /** The model and effort can be changed mid-session. */
  modelSwitch: boolean;
  /** What the spend figure means: real USD, or GitHub Copilot AI credits. */
  costUnit: 'usd' | 'credits';
}

/** Settings for the GitHub Copilot CLI backend. The CLI owns its own login. */
export interface CopilotSettings {
  /** Full path to `copilot` when it is not on PATH (GUI launches miss PATH). */
  path?: string | null;
}

/** What the engine found out about the local Copilot CLI. */
export interface CopilotStatus {
  installed: boolean;
  path: string | null;
  version: string | null;
  /** A session can be created: the CLI is signed in (or uses a BYOK provider). */
  signedIn: boolean;
  /** GitHub account the CLI last signed in with, when readable. */
  account: string | null;
  /** GitHub host that account is on (github.com or a GHE host). */
  host: string | null;
  /** The CLI is new enough to surface ask_user as ACP elicitation. */
  questions: boolean;
  /** Why the backend cannot be used, when it cannot. */
  error: string | null;
  /** The CLI path set in Settings is missing or cannot be started (nothing else is used instead); null when fine or unset. */
  pathProblem?: string | null;
}

/**
 * The signed-in account's monthly Copilot premium quota (GitHub's `copilot_internal/user` `premium_interactions`).
 * Account-wide, not per session. Absent while unknown or when it cannot be read; a plan without a cap says `unlimited`.
 */
export interface CopilotQuota {
  /** Share of the monthly quota left, 0-100. Null on an unlimited plan. */
  percentLeft: number | null;
  unlimited: boolean;
  /** AI credits (or premium requests) used and granted this month, when GitHub says. */
  used: number | null;
  total: number | null;
  /** When the quota resets, ISO date (`2027-01-01`). */
  resetsAt: string | null;
  /** When the engine read it, ISO. */
  fetchedAt: string;
}


export interface Scope {
  id: string;
  kind: ScopeKind;
  label: string;
  /** Folder path (folder scopes) or the app-owned clone path (repo scopes). */
  path: string;
  host?: string;
  repo?: string;
  addedAt: string;
  /**
   * Set when the scope's folder is an OpenSpec root (it has `openspec/`).
   * Computed on every read by the OpenSpec feature; never stored.
   */
  openspec?: OpenSpecInfo | null;
  /** Repo scopes: whether the app's clone of the repo is there. Computed on every read, never stored. */
  clone?: ScopeClone;
  /**
   * The app's own folder, where sessions that belong to no repo or folder run. It is a real scope so
   * artifacts, My Notes, memory and terminals keep working, but it is never a workspace the user sees
   * or picks, and it has no Workspace Master. Derived from the folder's path, never stored.
   */
  internal?: boolean;
  /** Added by the app so an OpenSpec change can use a code repo: not listed as a workspace. Adding it by hand clears this. */
  background?: boolean;
  /**
   * Set on a multi-repo workspace (ADR-0062): the ids of its repos and folders, in order. The workspace itself is a
   * folder the app owns (its sessions and shared instructions live there); its members stay normal workspaces.
   */
  members?: string[];
  /** The multi-repo workspace this repo or folder belongs to. Computed on every read, never stored. */
  group?: string;
}

/** The app's clone of a repo scope: being fetched (or waiting its turn), failed with a readable error, or on disk. */
export interface ScopeClone {
  state: 'cloning' | 'failed' | 'ready';
  /** Why it failed, with any credentials removed. */
  error?: string;
}

/** A repository the signed-in `gh` account can see, offered while adding a repo. */
export interface RepoSuggestion {
  host: string;
  /** `owner/name`. */
  repo: string;
  description?: string;
  private?: boolean;
}

/** `GET /api/repos`: suggestions for the Add form, from every host `gh` is signed in to (or the one asked for). */
export interface RepoSuggestions {
  repos: RepoSuggestion[];
  /** Why the list may be incomplete or empty: `gh` missing, not signed in, a host that failed. */
  note: string | null;
}

// ---------- OpenSpec (features/openspec) ----------

/** The OpenSpec CLI as found on this machine. */
export interface OpenSpecCliInfo {
  found: boolean;
  version: string | null;
  /** The binary that is run, when found. */
  path: string | null;
  /** Why it could not be found or run. */
  error: string | null;
}

export interface OpenSpecInfo {
  /** Absolute path of the folder that holds `openspec/`. */
  root: string;
  /** `id` of `.openspec-store/store.yaml`: the folder is a planning store. */
  storeId: string | null;
  /** `schema` of `openspec/config.yaml`. */
  schema: string | null;
  activeChanges: number;
  /** The team names its changes after Jira issues, or its OpenSpec config speaks of Jira: only then is a missing Jira set-up worth a warning. */
  usesJira?: boolean;
  /** Null until the CLI has been probed once. */
  cli: OpenSpecCliInfo | null;
}

/** One artifact the change's schema declares, in schema order. */
export interface OpenSpecArtifact {
  id: string;
  /** File or glob relative to the change folder (`proposal.md`, `specs/**\/*.md`). */
  generates: string;
}

export interface OpenSpecSchemaInfo {
  name: string;
  artifacts: OpenSpecArtifact[];
  /** `custom`: read from `openspec/schemas/<name>/schema.yaml`; `builtin`: the default OpenSpec schema. */
  source: 'custom' | 'builtin';
  /** Why the custom schema could not be read (the builtin one is used instead). */
  error: string | null;
}

export type OpenSpecStep = 'Propose' | 'Apply' | 'Archive';

export interface ArtifactInfo {
  id: string;
  generates: string;
  present: boolean;
  /** Paths (relative to the scope root) of the files that exist for it. */
  paths: string[];
  /** Task progress, on the tasks artifact. */
  done?: number;
  total?: number;
}

export interface TaskItem {
  /** 1-based line in tasks.md. */
  line: number;
  text: string;
  done: boolean;
  /** Indentation level of a sub-task (0..3). */
  depth: number;
  /** The nearest heading above the item. */
  section: string;
}

export interface TaskList {
  path: string;
  items: TaskItem[];
  done: number;
  total: number;
}

export interface ReviewVerdict {
  verdict: 'APPROVE' | 'APPROVE_WITH_CHANGES' | 'REVISE' | null;
  changesApplied: 'yes' | 'no' | 'n/a' | null;
  /** APPROVE, or APPROVE_WITH_CHANGES once the changes are applied. */
  passed: boolean;
}

export interface ChangeSummary {
  /** Folder name: `<id>` for active changes, `YYYY-MM-DD-<id>` for archived ones. */
  id: string;
  /** The change name without the archive date. */
  name: string;
  title: string;
  archived: boolean;
  /** `YYYY-MM-DD` of an archived change. */
  archivedOn: string | null;
  /** Folder relative to the scope root, forward slashes. */
  path: string;
  step: OpenSpecStep;
  /** Index of `step` in Propose, Apply, Archive. */
  stepIndex: number;
  label: string;
  tasks: { done: number; total: number } | null;
  /** Only when the schema has a review artifact and review.md exists. */
  review: ReviewVerdict | null;
  modifiedAt: string | null;
  /** When the change was made. The lists are in this order, newest first, so a row stays where it is while agents work. */
  createdAt?: string;
  /** The OpenSpec root of the change's own checkout (ADR-0074); absent when it lives in the workspace's own folder. */
  folder?: string;
  /**
   * The branch the change's own checkout is on (ADR-0074); absent when it lives in the workspace's folder, whose
   * branch is `OpenSpecOverview.branch`. A branch holds the changes that are on it: this is how the UI finds the active
   * change of a branch (ADR-0082).
   */
  branch?: string;
  /**
   * What every session of the change spent: archived and deleted ones included (see `ChangeCost`). `credits` only when
   * any of them ran on Copilot. Absent when nothing was spent.
   */
  spent?: { usd: number; credits?: number };
}

/** A text file of a change, with the etag a save must quote. */
export interface OpenSpecDocument {
  path: string;
  /** Path inside the change folder. */
  name: string;
  text: string;
  etag: string;
  editable: boolean;
}

export type DeltaKind = 'added' | 'modified' | 'removed' | 'renamed';

export interface DeltaChange {
  kind: DeltaKind;
  name: string;
  before: string | null;
  after: string | null;
  /** RENAMED: the old name. */
  from?: string;
  /** REMOVED: the `**Reason**:` line. */
  reason?: string | null;
  /** MODIFIED/REMOVED/RENAMED of a requirement the main spec does not have. */
  missing?: boolean;
  /** ADDED of a requirement the main spec already has. */
  exists?: boolean;
}

export interface DeltaFile {
  /** Delta spec path relative to the scope root. */
  path: string;
  capability: string;
  hasMain: boolean;
  counts: Record<DeltaKind, number>;
}

export interface DeltaSpec {
  path: string;
  capability: string;
  mainPath: string;
  hasMain: boolean;
  etag: string;
  changes: DeltaChange[];
  /** Main-spec requirements the delta leaves alone. */
  unchanged: number;
  /** False when no ADDED/MODIFIED/REMOVED/RENAMED section was found. */
  parsed: boolean;
}

/** What the files of a change say, without the stage/session layer. */
export interface ChangeFiles extends ChangeSummary {
  artifacts: ArtifactInfo[];
  documents: OpenSpecDocument[];
  taskList: TaskList | null;
  deltas: DeltaFile[];
}

/** The tag of a session started for an OpenSpec change (`stage` is null for a change's Change Master). */
export interface OpenSpecSessionTag {
  change: string;
  stage: string | null;
  /**
   * What this run of the stage is for, when the stage name alone does not say which run it is: a Runbook session names
   * its env and repo ("Local env · planning-ui"), a link session the services it links ("web → api"). Absent on the
   * stages that run once per change (Apply, Sync, Archive…), whose stage tag is the whole story. Two sessions of one
   * stage with different subjects are different things: neither replaces the other.
   */
  subject?: string;
  /** A Checks session (ADR-0090): the checks its parallel run covers, by name. */
  checks?: string[];
}

/** Why a stage would repeat work: its step is done, or earlier sessions of it exist. */
export interface StageFollowUp {
  done: boolean;
  sessions: number;
  reason: string;
}

/** One stage button of a change, computed by the engine (`stages.ts`). */
export interface StageAction {
  name: string;
  step: OpenSpecStep;
  /** `run`: the step's own work; `extra`: a one-off job around the change. */
  kind: 'run' | 'extra';
  icon: string | null;
  enabled: boolean;
  /** Why it cannot start now (tooltip), or null when enabled. */
  waitText: string | null;
  /** A session of this stage is working or waiting for the user. */
  running: { sessionId: string; state: 'running' | 'needs' } | null;
  /** The newest session of this stage that still exists. */
  lastRun: { sessionId: string; at: string } | null;
  followUp: StageFollowUp | null;
}

export interface StageNext {
  name: string;
  text: string;
  enabled: boolean;
  waitText: string | null;
  /**
   * Set when Next stands for the code checks that never ran or went out of date (they come before Sync, and before
   * Archive while the change still has to sync; once Sync has finished, Archive is next and `checks` is absent): the
   * names, in the order they run. Starting Next runs these as one check run, not the stage `name`.
   */
  checks?: string[];
}

export interface StepActivity {
  step: OpenSpecStep;
  state: 'running' | 'needs';
  sessionId: string;
  stage: string | null;
}

export interface ChangeDetail extends ChangeFiles {
  actions: StageAction[];
  /** The primary "Next" action, or null once archived. */
  next: StageNext | null;
  /** Sessions tagged with this change, newest first. */
  sessions: SessionSummary[];
  activity: StepActivity[];
  /** Why Apply cannot start because of review.md (null when it can). */
  reviewGate: string | null;
  /** The user chose "Apply anyway" for this change. */
  reviewOverride: boolean;
  /** What the change's sessions cost, per step (Phase 4.7). */
  cost?: ChangeCost;
  /** The human summary (`summary.md`) and whether it is out of date (Phase 4.6). */
  humanSummary?: HumanSummaryState;
}

/** What starting a stage would do: the composed prompt and the session set-up. */
export interface StagePreview {
  change: string;
  stage: string;
  prompt: string;
  /** The full prompt, when `prompt` is a follow-up. */
  fullPrompt: string;
  followUp: StageFollowUp | null;
  skill: string | null;
  /** How the skill was chosen (`your choice`, `name has "apply"`, …). */
  skillMatchedBy: string | null;
  /** Skills that can run a stage (OpenSpec ones and the folder's own). */
  skillOptions: string[];
  presetId: string;
  model: string | null;
  thinking: string;
  /** Copilot only; absent = the last used one. */
  contextTier?: ContextTier | null;
  /** PI only; absent = the last used one, null = the model's maximum. */
  contextLimit?: number | null;
  tier: 'strong' | 'normal';
  enabled: boolean;
  waitText: string | null;
}

export interface StageStartInput {
  notes?: string;
  /** The prompt as the user edited it (replaces the composed one). */
  prompt?: string;
  /** The id the new session gets; the composer creates it before sending so the rail can adopt the session at once. */
  sessionId?: string;
  presetId?: string | null;
  model?: string | null;
  thinking?: string | null;
  contextTier?: ContextTier | null;
  contextLimit?: number | null;
  /** A skill name, or '' for a plain session; absent = the resolved skill. */
  skill?: string | null;
  /** What this run is for, when the stage alone does not say which run it is (see `OpenSpecSessionTag.subject`). */
  subject?: string;
  /** false: send the full prompt even when the stage already ran. */
  followUp?: boolean;
  /** A Checks start (ADR-0090): the checks its parallel run covers, by name; absent = the one stage started. */
  checks?: string[];
}

export interface StageInfo {
  name: string;
  step: OpenSpecStep;
  kind: 'run' | 'extra';
  tier: 'strong' | 'normal';
  presetId: string | null;
  template: string;
  /** A user-defined stage: from the settings library (`global`) or this folder (`scope`). */
  custom?: 'global' | 'scope' | null;
  check?: boolean;
  icon?: string | null;
}

export interface OpenSpecStageTier {
  model: string | null;
  thinking: string;
}

export interface OpenSpecStageDefaults {
  strong: OpenSpecStageTier;
  normal: OpenSpecStageTier;
}

/**
 * What one OpenSpec stage (or action, like Code review) starts its session with. A field left out
 * inherits: the workspace's choice falls back to the global one, which falls back to the tier.
 */
export interface OpenSpecStageChoice {
  presetId?: string;
  /** `provider/id`. */
  model?: string;
  thinking?: string;
  /** Copilot: the context tier. */
  contextTier?: ContextTier;
  /** PI: a token limit; null is the model's maximum. */
  contextLimit?: number | null;
}

/** Stage name to its choice; a stage without an entry inherits everything. */
export type OpenSpecStageSettings = Record<string, OpenSpecStageChoice>;

/**
 * The app-wide OpenSpec configuration (`settings.json` → `openspec`): the
 * stage prompts, skills, custom stages and switches every OpenSpec workspace
 * shares. Edited in Settings → OpenSpec.
 */
export interface OpenSpecSettings {
  /** The OpenSpec CLI binary, when it is not on PATH. */
  cliPath?: string | null;
  /** Legacy tier defaults (before they were per backend); read through `stageDefaultsFor`. */
  stageDefaults?: OpenSpecStageDefaults;
  /** Per-backend tier defaults (no longer edited in Settings). */
  stageDefaultsByBackend?: Partial<Record<BackendId, OpenSpecStageDefaults>>;
  /** Legacy global stage choices (before they were per backend); read through `stageSettingsFor`. */
  stageSettings?: OpenSpecStageSettings;
  /** The model, effort and context each OpenSpec stage starts with, per backend. */
  stageSettingsByBackend?: Partial<Record<BackendId, OpenSpecStageSettings>>;
  /** User-defined stages; every OpenSpec workspace can run them. */
  customStages?: CustomStage[];
  /** Edited prompt templates by stage name. An absent or empty entry uses the stage's built-in prompt. */
  templates?: Record<string, string>;
  /** Skill per stage; '' means a plain session, absent means automatic. */
  skills?: Record<string, string>;
  /** Shipped stages turned on or off, by name. A missing name uses the stage's default (on). */
  shippedStages?: Record<string, boolean>;
  /**
   * The deploy mode of the repos that have one, by target key (`repoTargetKey`: `repo:host/owner/name` or
   * `folder:<path>`). App-wide, so every workspace and change that touches a repo reads the same answer; an absent key
   * means the user has not picked a mode for that repo yet. Internal persisted state, not edited in Settings.
   */
  deployModes?: Record<string, DeployMode>;
  /**
   * The GitHub Actions workflow and last inputs each repo deploys with manually, by target key. App-wide like
   * `deployModes`; internal persisted state, not edited in Settings.
   */
  deployWorkflows?: Record<string, DeployWorkflowChoice>;
}

/**
 * How a repo's pushed work reaches its feature environment: `push` deploys automatically, `manual` is deployed by hand.
 * A repo with no stored mode has not been chosen yet.
 */
export type DeployMode = 'push' | 'manual';

/** Per-scope OpenSpec choices (`<dataDir>/openspec/<scopeId>.json`). */
export interface OpenSpecScopeSettings {
  /** Changes the user chose to "Apply anyway". */
  reviewOverrides: string[];
  /** The order of the code checks in the Checks strip (names; unknown ones are ignored). */
  checkOrder: string[];
  /** Legacy workspace stage choices (before they were per backend); read through `scopeStageSettingsFor`. */
  stageSettings?: OpenSpecStageSettings;
  /** This workspace's model, effort and context per stage and backend; each field overrides the global choice. */
  stageSettingsByBackend?: Partial<Record<BackendId, OpenSpecStageSettings>>;
  /**
   * The workspace-wide repo list of earlier versions. Read once to give the changes that existed then their own
   * picks, then dropped: code repos belong to a change, not to the workspace.
   */
  legacyRepos?: RepoTarget[];
  /** The repos each change targets, by change id; a change nobody picked for keeps the key absent. */
  changeRepos: Record<string, RepoTarget[]>;
  /** Of `changeRepos`, the repos an agent added (by target key): an agent may drop these again, never the user's picks. */
  agentRepos: Record<string, string[]>;
  /**
   * Manual deploy marks: per change, by repo target key, the pushed head time (ms) the user marked as deployed. A
   * newer push is not covered and needs another manual deploy; absent means nothing was marked. The deploy mode and
   * manual workflow preference are app-wide (`OpenSpecSettings.deployModes` / `deployWorkflows`), not per scope; files
   * written before they moved there still hold `deployModes`, `deployOnPush` and `deployWorkflows`, read once into the
   * app-wide settings and then dropped.
   */
  manualDeploys?: Record<string, Record<string, number>>;
  /** The other pull requests each change tracks (the sidebar's Related PRs); a change with none keeps the key absent. */
  relatedPrs?: Record<string, RelatedPr[]>;
}

/**
 * How a code check stands: never run, fresh (nothing changed since it last
 * finished) or stale (the code changed after it, with `changedAt`).
 */
export type CheckRun =
  | { kind: 'never' }
  | { kind: 'fresh'; at: string; sessionId: string }
  | { kind: 'stale'; at: string; sessionId: string; changedAt: string; sources: string[] };

/** One check of the Checks strip: a stage that reviews the code (`StageDef.check`). */
export interface CheckState {
  name: string;
  icon: string | null;
  run: CheckRun;
  /** What its last run found (ADR-0090), when it ran in a Checks run: status and counts by severity, and the combined report file in the review folder. */
  result?: { status: import('./checks.js').CheckStatus; counts: import('./checks.js').CheckCounts; report?: string | null } | null;
  enabled: boolean;
  /** Why it cannot start now, or null. */
  waitText: string | null;
  running: { sessionId: string; state: 'running' | 'needs' } | null;
}

/** When the code (outside `openspec/`) last changed, and where that was read. */
export interface CodeChange {
  /** A label for the place: the scope's folder, or a target repo (`owner/name`). */
  name: string;
  changedAt: string | null;
  /** What changed last: `commit <sha>` or a file path. */
  what: string | null;
  error: string | null;
  /** Where the checkout stands: its branch (null when detached) and HEAD. Absent from older engines. */
  branch?: string | null;
  commit?: string | null;
  /** Files with changes that are not committed (outside `openspec/`), and the first few of them. */
  dirty?: number;
  dirtyFiles?: string[];
}

/**
 * One code repo an OpenSpec store's changes work in: a local folder (a checkout this machine has) or a remote repo
 * (cloned into the app's own folder on first use). Both are howlness scopes: the id follows from the target, so a
 * target the user removed from the workspace can be added again without losing which repo it was.
 */
export type RepoTarget = { kind: 'folder'; path: string } | { kind: 'repo'; host: string; repo: string };

export const MAX_CHANGE_REPOS = 30;

/**
 * The environments a repo has a runbook for: its services on this machine (`local`) and its feature deployment in the
 * cluster (`k8s`). A repo's runbook of one environment is `runbooks/<slug>.<env>.md` in the change's env folder.
 */
export type RunbookEnv = 'local' | 'k8s';
export const RUNBOOK_ENVS: readonly RunbookEnv[] = ['local', 'k8s'];

/**
 * The file name (without `.<env>.md`) of a repo's runbook in a change's env folder, `runbooks/<slug>.<env>.md`. A repo name is
 * reduced to letters, digits, `.`, `_` and `-` (anything else becomes `-`), never starts with a dot and stays short, so
 * it can never name a path outside `runbooks/`. Empty when nothing usable is left: the caller refuses it.
 * The engine and the app use this one function, so the file the app asks for is the file the engine reads.
 */
export function runbookSlug(repo: string): string {
  return String(repo ?? '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+/, '')
    .replace(/[.-]+$/, '')
    .slice(0, 80);
}

export interface RepoCandidates {
  candidates: Array<{ name: string; target: RepoTarget }>;
  unavailable: Array<{ name: string; reason: string }>;
  note: string | null;
}

/** How a target repo of a change stands (features/openspec, Phase 4.1). */
export type TargetRepoState =
  /** `dir` is on the change's branch (a worktree, the repo's own folder, or the store itself). */
  | 'ready'
  /** The repo is a howlness scope, but the change has no worktree there yet: Prepare creates it. */
  | 'missing'
  /** No howlness repo or folder matches the name: add one (see `suggest`). */
  | 'no-scope'
  /** The matched folder is not a git repo, or git failed (see `note`). */
  | 'error';

/** One code repo a change targets, mapped to a howlness scope and its worktree for the change. */
export interface TargetRepo {
  /** What to call it: `owner/name`, the folder's name, or the store's own label. */
  name: string;
  /** The target this row is (a folder or a remote repo), so the panel can add or remove it from the change's picks. */
  target?: RepoTarget;
  /** The store itself is the target: openspec/ lives in the code repo (no worktree, zero set-up). */
  self: boolean;
  /** Where the selection came from: the change's own picks, or the plain root's own folder. */
  source: 'change' | 'self';
  scopeId: string | null;
  scopeLabel: string | null;
  host: string | null;
  /** `owner/name` on `host`, when known. */
  repo: string | null;
  /** The folder sessions work in for this change (null until it exists). */
  dir: string | null;
  /** The change's worktree in this repo (existing or where Prepare puts it); null for the store itself. */
  worktree: string | null;
  /** When the worktree is missing: what Prepare will do for this repo, one action per line; null/absent otherwise. */
  prepareSteps?: string[] | null;
  state: TargetRepoState;
  /** The branch `dir` is on now. */
  current: string | null;
  /** Uncommitted files in `dir`. */
  changed: number;
  note: string | null;
  /** What to add as a howlness scope when none matches (`no-scope`). */
  suggest: { kind: 'folder'; path: string } | { kind: 'repo'; host: string; repo: string } | null;
  /** The pull request of the change's branch in this repo. */
  pr: PullRequest | null;
  /** An agent added this repo (the user may still remove it; an agent may remove only these). */
  agent?: boolean;
  /**
   * How this repo deploys to its feature environment: 'push' (pushed work deploys once CI passes and the K8s services
   * may need re-linking), 'manual' (deployed by hand and marked), or null/absent when no mode was picked yet.
   */
  deployMode?: DeployMode | null;
  /** When the branch head was committed (ms), null when the branch has no head or no checkout. */
  headAt?: number | null;
  /** When the user marked this repo deployed for this change (ms, the push it covered), when its deploy mode is manual. */
  manualDeployedAt?: number | null;
  /** The repo's deploy mode is manual and its pushed work is newer than the K8s links and not covered by a deploy mark. */
  manualDeployPending?: boolean;
  /** The workflow the repo deploys with manually and the inputs last given, when one was chosen. */
  deployWorkflow?: DeployWorkflowChoice | null;
}

/** The manual-deploy workflow a repo of a change remembers: its id or file path, and the last inputs given. */
export interface DeployWorkflowChoice {
  /** The workflow's file path (`…/deploy.yml`) or its numeric id as a string. */
  workflow: string;
  inputs: Record<string, string>;
}

/**
 * One input of a dispatchable GitHub Actions workflow (`on.workflow_dispatch.inputs`), as GitHub's Run workflow form
 * shows it: its type, whether it is required, its default and (for a choice) its options.
 */
export interface WorkflowInput {
  name: string;
  type: 'string' | 'choice' | 'boolean' | 'environment' | 'number';
  required: boolean;
  default: string | null;
  options: string[];
  description: string | null;
}

/** A workflow of a repo that can be dispatched by hand (it has `on: workflow_dispatch`), with its inputs. */
export interface DeployWorkflow {
  id: number;
  name: string;
  path: string;
  inputs: WorkflowInput[];
}

/** One run of a dispatched workflow, as GitHub reports it. */
export interface DeployRun {
  id: number;
  /** queued, in_progress, completed, … */
  status: string;
  /** success, failure, cancelled, … (null until it completes). */
  conclusion: string | null;
  url: string;
  createdAt: string;
}

/** The code repos of a change, its branch and the store's own pull request for it. */
export interface ChangeRepos {
  change: string;
  /** The branch recorded in clarify.md, else `feat/<change>`. */
  branch: string;
  branchSource: 'clarify' | 'default';
  /** A plain OpenSpec root inside a code repo: the folder is the only target, so there is nothing to set up. */
  single: boolean;
  /** The change has a proposal: after Propose its repos should be picked (see `warning`). */
  hasProposal: boolean;
  /** Why the change has nowhere to work yet (no repos picked, or none of them usable), or null when it is ready. */
  warning: string | null;
  store: {
    /** The branch the store folder is on now. */
    current: string | null;
    host: string | null;
    repo: string | null;
    /** The pull request of the change's branch in the store's repo. */
    pr: PullRequest | null;
  };
  repos: TargetRepo[];
  /** Repos whose worktree Prepare would create. */
  missing: number;
}

/** A change's repos as the panel sends them back. */
export interface ChangeReposPayload {
  repos: RepoTarget[];
}

/** POST …/repos/prepare: what was created, and the repos after it. */
export interface PrepareReposResult {
  repos: ChangeRepos;
  results: Array<{ name: string; action: 'created' | 'checked-out' | 'already' | 'skipped' | 'failed'; dir: string | null; note: string | null }>;
}

/** GET …/openspec/prs: the store's GitHub repo and, per active change, its branch and pull request there. */
export interface OpenSpecPrs {
  host: string | null;
  repo: string | null;
  changes: Record<string, { branch: string; pr: PullRequest | null }>;
}

/** A pull request another repo's work gates a change on, tracked in the change's sidebar. `agent` marks one an agent added. */
export interface RelatedPr {
  host: string;
  /** owner/name */
  repo: string;
  number: number;
  agent?: boolean;
}

/** How one tracked pull request stands now; a failed read keeps the ref and sets `error`. */
export interface RelatedPrState extends RelatedPr {
  title: string | null;
  url: string;
  /** GitHub's own state (OPEN, CLOSED, MERGED); null when it could not be read. */
  state: string | null;
  draft: boolean;
  base: string | null;
  approvals: number | null;
  /** Approving reviews the base branch requires; null when none is set or the settings could not be read. */
  requiredApprovals: number | null;
  /** Whether that number was readable: false when the branch's protection settings could not be read. Absent on older engines. */
  requiredApprovalsKnown?: boolean;
  /** The approval chip text ("Approved 1/2", "Approvals 0/2", "1 approval"), absent when there is nothing to say. */
  approval: ReportFlag | null;
  /** Commits the base has that the PR branch lacks; null for a PR that is not open or when it could not be counted. */
  behindBy: number | null;
  /** Merging it would conflict with its base; null for a PR that is not open or was not read. */
  conflict: boolean | null;
  readAt: string;
  error: string | null;
}

/** GET …/openspec/changes/:change/related-prs, and what add/remove return. */
export interface RelatedPrs {
  change: string;
  prs: RelatedPrState[];
}

/** Why an open pull request looks related to a change: its branch, a Jira key, a mention in the change's files, or an own repo's branch. */
export interface RelatedPrReason {
  kind: 'branch' | 'key' | 'mention' | 'own';
  /** The chip text, e.g. "same branch", "PROJ-129304 in branch", "mentioned in proposal". */
  label: string;
}

/** An open pull request the user may want to track, with the reasons it was suggested. Never added without a click. */
export interface RelatedPrCandidate extends RelatedPr {
  title: string;
  url: string;
  draft: boolean;
  headRef: string | null;
  reasons: RelatedPrReason[];
}

/** GET …/openspec/changes/:change/related-prs/candidates: open PRs likely related to the change, best first, tracked ones left out. */
export interface RelatedPrCandidates {
  change: string;
  candidates: RelatedPrCandidate[];
  /** Why the list may be incomplete (a repo that could not be read); null when every repo was read. */
  note: string | null;
}

export type ReportTone = 'bad' | 'warn' | 'info' | 'ok';

/** One thing worth the user's attention in a change report: a short sentence, no data the user did not ask for. */
export interface ReportFlag {
  tone: ReportTone;
  text: string;
}

/** How one code repo of a change stands: its pull request, its comments and the local work not on GitHub yet. */
export interface ReportRepo {
  /** Absent on older engines. No checks reported is not a pass. */
  passingChecks?: number;
  failedCount?: number;
  commentsIncomplete?: boolean;
  coverageError?: string;
  name: string;
  self: boolean;
  host: string | null;
  repo: string | null;
  /** The branch the change works on, and the one the checkout is on now. */
  branch: string;
  current: string | null;
  pr: {
    number: number; title: string; url: string; state: string; draft: boolean; review: 'approved' | 'changes_requested' | 'pending' | null;
    /** Distinct reviewers whose latest review approves; absent when the reviews were not read. */
    approvals?: number;
    /** Approving reviews the base branch requires; null when none is set or the settings could not be read. */
    requiredApprovals?: number | null;
    /**
     * Whether that number was readable: true when the rule was read (a count, or none at all), false when the settings
     * could not be read (classic branch protection needs repo admin). Absent on older engines, which is treated as unknown.
     */
    requiredApprovalsKnown?: boolean;
    /** Commits the base branch has that the pull request branch lacks; null when not open or when it could not be counted. */
    behindBy?: number | null;
    /** The branch it merges into, and whether merging it would conflict (absent when it does not, or GitHub has not worked it out). */
    base?: string;
    conflict?: boolean;
  } | null;
  failingChecks: string[];
  /** Why GitHub never started the checks (a billing problem, say), in its own words: they count as neither failing nor passing. */
  notStarted?: string;
  pendingChecks: number;
  /** Open comments of other people (bots and the viewer's own left out), by author. */
  comments: { open: number; byAuthor: Array<{ author: string; count: number }>; sinceLastCommit: number } | null;
  local: { changed: number; unpushed: number | null; behind: number; lastCommitAt?: string | null } | null;
  /** Empty when nothing needs attention. */
  flags: ReportFlag[];
}

/**
 * How the store's own repo (the one holding openspec/) stands for a change, for the graph's specs lane: the same facts
 * as a code repo, without flags, plus the change's own files that are not committed. The store is read even when it has
 * no pull request yet; it counts for nothing in the report's flags or headline.
 */
export interface ReportSpecs extends Omit<ReportRepo, 'flags'> {
  /** Files under the change's own folder that are not committed (`local.changed` counts the whole store). */
  changeFiles: number;
}

/** GET …/openspec/changes/:change/report: the status of a change in a shape the `howl-status` block draws. */
export interface ChangeReport {
  /** A partial read, e.g. when GitHub timed out before the reply. */
  coverageGap?: string;
  verification?: 'Not run' | 'Unavailable' | 'Passed' | 'Passed with warnings' | 'Failed' | 'Stale';
  codeReview?: 'Not run' | 'Unavailable' | 'Running' | 'Complete' | 'Findings' | 'Stopped' | 'Failed' | 'Stale';
  change: string;
  title: string;
  readAt: string;
  step: OpenSpecStep;
  label: string;
  tasks: { done: number; total: number } | null;
  /** Task progress per section of tasks.md, for the sections that are not finished. */
  openSections: Array<{ section: string; done: number; total: number }>;
  review: { verdict: string; tone: ReportTone } | null;
  sessions: { total: number; running: number; waiting: number };
  /** Change-level flags: review, tasks, checks, sessions that wait, spec files not committed. */
  flags: ReportFlag[];
  repos: ReportRepo[];
  /** The store's repo as the graph's specs lane draws it; null when the store has no repo to read, absent on older engines. */
  specs?: ReportSpecs | null;
  headline: ReportFlag;
}

export interface ChecksReport {
  change: string;
  /** Empty until the change has code to check (tasks.md exists). */
  checks: CheckState[];
  order: string[];
  code: CodeChange[];
}

export interface ChecksRunResult {
  /** The one Checks session that runs the picked checks side by side (ADR-0090), or nothing when every check was refused. */
  started: SessionSummary[];
  refused: Array<{ name: string; reason: string }>;
}

/** The global per-stage choices and the stages they can be set for (Settings page). */
export interface OpenSpecGlobalStageSettings {
  stages: StageInfo[];
  stageSettings: OpenSpecStageSettings;
  /** The backend these stage choices belong to. */
  backend?: BackendId;
}

export interface OpenSpecSettingsPayload {
  scope: OpenSpecScopeSettings;
  /** The backend these resolved stage choices belong to. */
  backend?: BackendId;
  /** The global per-stage choices for `backend`, which the workspace's choices override. */
  stageSettings: OpenSpecStageSettings;
  /** The workspace's own stage choices for `backend`. */
  scopeStageSettings?: OpenSpecStageSettings;
  stages: StageInfo[];
}

/**
 * GET/PUT `/api/openspec/config`: the app-wide stage configuration (Settings → OpenSpec).
 * `templates` and `skills` only carry overrides; built-in defaults live on `stages`.
 */
export interface OpenSpecConfigPayload {
  templates: Record<string, string>;
  skills: Record<string, string>;
  customStages: CustomStage[];
  shippedStages: Record<string, boolean>;
  /** Every stage any OpenSpec workspace can run, with its built-in prompt template. */
  stages: StageInfo[];
  /** Prompt template variables the engine fills in, in display order. */
  variables: string[];
  /** The stages that ship with howlness (on unless the user turned them off). */
  shipped: ShippedStageInfo[];
  /** Skills that can run a stage in at least one OpenSpec workspace. */
  skillOptions: string[];
}

/** A patch of the app-wide OpenSpec configuration: a null template/skill removes the override. */
export interface OpenSpecConfigPatch {
  templates?: Record<string, string | null>;
  skills?: Record<string, string | null>;
  customStages?: CustomStage[];
  shippedStages?: Record<string, boolean>;
}

// ---------- OpenSpec Phase 4 extras ----------

/**
 * A user-defined stage: a prompt template that starts a tagged session like a
 * built-in stage (skill resolution, template variables, follow-ups, gates).
 * `check: true` makes it a code check (Checks strip, out of date when the code
 * changes). Validated by the engine (features/openspec/custom.ts).
 */
export interface CustomStage {
  name: string;
  step: OpenSpecStep;
  /** Words a skill name can contain to run this stage, best first. */
  words: string[];
  /** The skill that runs it when no skill name has one of `words`. */
  own?: string | null;
  /** Preset the session starts on (default: the user's default preset). */
  preset?: string | null;
  /** The prompt template (`{change}`, `{target repos}`, `{env folder}`, …). */
  task: string;
  /** Where its earlier work lives, for the follow-up prompt. */
  context?: string | null;
  check?: boolean;
  icon?: string | null;
  tier?: 'strong' | 'normal';
  /** On-request MCP servers its sessions get (`McpServerConfig.onRequest`), such as `kubernetes`. */
  mcp?: string[] | null;
}

// ---------- OpenSpec Phase 5 parity (5.2 local env, 5.5 code reviews) ----------

export type LocalServiceStatus = 'running' | 'unhealthy' | 'starting' | 'stopped' | 'unknown';

/** One service of a change's environment (`<env folder>/env.json`), probed now. */
export interface LocalEnvService {
  name: string;
  repo: string | null;
  /** A feature-branch deployment in a cluster: shown and probed, never started or stopped by the app. */
  remote: boolean;
  port: number | null;
  url: string;
  status: LocalServiceStatus;
  detail: string;
  canStart: boolean;
  canStop: boolean;
  /** The exact shell commands env.json declares, shown before they run (a Start or Stop must echo them back as `confirm`). */
  startCommand: string | null;
  stopCommand: string | null;
  /** Stop ends what listens on the port (env.json gives no stop command). */
  stopsByPort: boolean;
  /** The log file a Start writes, when one exists. */
  log: string | null;
  namespace: string | null;
  deployment: string | null;
  feature: string | null;
  /**
   * Set while the code or the setting this service was started from has moved on: a quiet marker on the row and a
   * Reload button. Never acted on by the app: restarting a dev server mid-thought is the user's call.
   */
  stale?: LocalEnvStale | null;
}

/** Why a local service is no longer what it started as, and since when it ran. */
export interface LocalEnvStale {
  /** One sentence: what changed (the checkout's HEAD, or the setting it reads). */
  reason: string;
  /** When the service was started. */
  since: string;
}

/** A setting that makes one service call another: a git-ignored file key, or a ConfigMap key in a cluster. */
export interface LocalEnvLink {
  /** Its index in env.json's `links`; a link found in the code has a text id (`auto:<from>><to>`). */
  id: number | string;
  type: 'file' | 'configmap';
  from: string;
  to: string;
  setting: string;
  key: string;
  value: string;
  unlinkValue: string | null;
  file: string | null;
  repo: string | null;
  status: 'linked' | 'unlinked' | 'unknown';
  detail: string;
  /** The local file action can flip this link. OpenSpec cluster actions use `cluster`. */
  canToggle: boolean;
  canUnlink: boolean;
  toRemote: boolean;
  namespace: string | null;
  configmap: string | null;
  checkedAt: string | null;
  /** Nobody declared it: it was read from the code, so it is a hint (no buttons). */
  auto: boolean;
  /** A cluster link with a check script: the app reads its state itself. */
  hasCheck: boolean;
  /** The last run of the check script failed; the recorded reading is shown. */
  checkFailed: boolean;
  /** Why the last reading failed, when it did: an expired cluster login, no kubectl, no connection, or something else. */
  checkIssue?: 'login' | 'tool' | 'network' | 'other' | null;
  cluster?: {
    /** Current revision of the saved operator approval, or null when the target needs review. */
    approval: string | null;
    blocked: string | null;
    result: FeatureLinkResult | null;
    /** The approved target, so the row can show what it will change in every state (not only while it is reviewed). */
    target?: FeatureLinkTarget | null;
  };
}

export interface FeatureLinkTarget {
  context: string;
  namespace: string;
  configmap: string;
  key: string;
  deployment: string;
  value: string;
  unlinkValue: string;
}

export interface FeatureLinkReview {
  confirmation: string;
  target: FeatureLinkTarget;
  apiServer: string;
}

export interface FeatureLinkResult {
  outcome: 'approved' | 'verified' | 'no-op' | 'refused' | 'rolled-back' | 'unresolved';
  config: 'linked' | 'unlinked' | 'unknown';
  rollout: 'ready' | 'failed' | 'unknown' | 'not-started';
  message: string;
  at: string;
  /**
   * The deployment a verified rollout was verified on: the uid and generation it had when the match was confirmed. A
   * later restart moves the generation on, and the result then reads as stale rather than as still verified.
   */
  verified?: { uid: string; generation: number } | null;
  /** Set when a later read found the verified deployment had restarted since (its message says so). */
  stale?: boolean;
}

/**
 * `GET …/changes/:change/env` and `GET /api/scopes/:id/env`: an environment as
 * env.json describes it, probed now. A workspace environment has no change: its
 * `change` is the workspace's label and its `dir` is `<data dir>/env/<scopeId>`.
 */
export interface LocalEnvStatus {
  change: string;
  /** `{env folder}`: env.json, RUNBOOK.md, the start scripts and the logs live here. */
  dir: string;
  /** env.json exists and is valid. */
  manifest: boolean;
  error: string | null;
  runbook: boolean;
  /**
   * The repos that have a Local env runbook (`{env folder}/runbooks/<repo>.local.md`, named by `runbookSlug`). The single
   * `runbook` above is only the workspace environment's (no change): a change's repos never fall back to it.
   */
  runbooks: string[];
  /** The repos that have a K8s env runbook (`{env folder}/runbooks/<repo>.k8s.md`). */
  k8sRunbooks: string[];
  canStartAll: boolean;
  /** env.json's top-level start command, shown before Start all runs it. */
  startAllCommand: string | null;
  services: LocalEnvService[];
  links: LocalEnvLink[];
}

export interface LocalEnvActionInput {
  /** `check` runs the check scripts of the cluster links now. */
  action: 'start' | 'stop' | 'link' | 'unlink' | 'check';
  /** A service name; empty with `start` = everything (env.json's `start`). */
  service?: string | null;
  /** With `start` and `stop`: the command text the operator was shown. Refused (409) when env.json says something else now. */
  confirm?: string;
  /** A link's `id`, with its `from` and `to` (refused when env.json changed meanwhile). */
  link?: number;
  from?: string;
  to?: string;
}

export interface LocalEnvActionResult {
  ok: true;
  /** The service to restart so it reads a changed link. */
  restart: string | null;
  status: LocalEnvStatus;
}

/**
 * `GET /api/scopes/:id/env/runbook`: the runbook of a workspace environment.
 * While the agent has not written one it answers the template, with
 * `exists: false` and an empty `etag`: saving it then creates the file.
 */
export interface WorkspaceEnvRunbook {
  text: string;
  /** When the file was last written; empty while there is none. */
  at: string;
  path: string;
  etag: string;
  exists: boolean;
}

/** `GET /api/scopes/:id/env/log?service=`: the end of one service's log. */
export interface WorkspaceEnvLog {
  text: string;
  path: string;
}

/** The body of `POST /api/scopes/:id/run` and `…/run/rediscover`. */
export interface WorkspaceRunInput {
  /** The exact start commands the run dialog showed; the engine refuses env.json that says something else (409). */
  confirm?: string[];
  /** What the user asked a rediscovery to look at again. */
  note?: string;
}

/**
 * `POST …/changes/:change/env/session`: starts a K8s env or Local env session for one
 * clear job (the click is the confirmation of exactly that change).
 * - `refresh`: read cluster settings for discovery (K8s env);
 * - `link-services`: discover a cluster setting (K8s env), or set up the local file so `from` can call `to` (Local env).
 */
export interface LocalEnvSessionInput {
  kind: 'refresh' | 'link-services';
  link?: number;
  from?: string;
  to?: string;
  note?: string;
}

/** One code-review document of a change (`{review folder}/<repo>.md`). */
export interface ChangeReviewDoc {
  name: string;
  /** The repo it reviews, from the file name. */
  repo: string;
  at: string;
  size: number;
  /** The code of that repo (or of the change) changed after the review was written. */
  stale: boolean;
  changedAt: string | null;
  /** Where the code changed, when stale. */
  sources: string[];
  /** The run that wrote it and the code it was started on; null for a review the app did not see start. */
  run?: ChangeReviewRun | null;
}

/** Where one repo's checkout stood when a check run started. */
export interface ReviewCodeState {
  name: string;
  branch: string | null;
  /** HEAD; null when the repo has no commit yet or could not be read. */
  commit: string | null;
  /** Files with uncommitted changes (outside `openspec/`): the commit alone does not describe the code then. */
  dirty: number;
  dirtyFiles: string[];
}

/** One check run (a session): when it started and the code it started on, per repo. */
export interface ChangeReviewRun {
  sessionId: string;
  stage: string;
  startedAt: string;
  code: ReviewCodeState[];
  /** When the check ended, for one check of a parallel Checks run (ADR-0090); absent on a stage session's record. */
  endedAt?: string;
  status?: import('./checks.js').CheckStatus;
  counts?: import('./checks.js').CheckCounts;
  /** The combined report the run wrote into the review folder (`checks-YYYYMMDD-HHMM.md`). */
  report?: string;
}

/** `GET …/changes/:change/reviews`: the review folder and its documents, newest first. */
export interface ChangeReviews {
  change: string;
  folder: string;
  reviews: ChangeReviewDoc[];
  /** Where each repo of the change stands now, to set beside the commit a review was written on. */
  code?: ReviewCodeState[];
}

export interface ChangeReviewText {
  name: string;
  at: string;
  text: string;
}

/** The review comments of one pull request of a change (a target repo's, or the store's). */
export interface ChangePrCommentsEntry {
  /** The target repo's name, or the store's folder name. */
  name: string;
  /** The store itself (its PR carries the change's OpenSpec files). */
  store: boolean;
  host: string | null;
  repo: string | null;
  dir: string | null;
  pr: PullRequest | null;
  comments: PrComments | null;
  /** Comments not handled on GitHub yet. */
  open: number;
  error: string | null;
}

/** `GET …/changes/:change/pr-comments`. */
export interface ChangePrComments {
  change: string;
  prs: ChangePrCommentsEntry[];
}

/** `GET …/changes/:change/pr-comments/code`: lines of a file in the checkout, to show around a review comment. */
export interface PrCodeWindow {
  path: string;
  /** Line number of `lines[0]` (1-based). */
  start: number;
  lines: string[];
  /** Lines in the whole file. */
  total: number;
}

/** The file format of exported custom stages. */
export interface CustomStageExport {
  howlness: 'openspec-stages';
  version: 1;
  stages: CustomStage[];
}

/** What the sessions of a change cost (`costUsd`, subagents included), per step of the bar. */
export interface ChangeCost {
  steps: Array<{ step: OpenSpecStep; usd: number; credits?: number }>;
  /** Sessions of no stage (the change's Workspace Master, untagged stages). */
  other: number;
  total: number;
  /** GitHub Copilot AI credits in total, when any of the change's sessions used Copilot. */
  credits?: number;
  /** What each session of the change cost, most credits (then USD) first; deleted sessions are one row. */
  sessions?: ChangeCostSession[];
}

/** One session's share of a change's cost. */
export interface ChangeCostSession {
  /** Absent for the row that stands for deleted sessions. */
  id?: string;
  title: string;
  stage: string | null;
  usd: number;
  credits?: number;
  removed?: boolean;
}

/** The human summary of a change (`summary.md` in its folder). */
export interface HumanSummaryState {
  path: string;
  exists: boolean;
  /** The artifacts changed since it was written (its `sources:` hash differs). */
  stale: boolean;
  /** The hash of what it would be written from now. */
  sourceHash: string;
}

export type CorrectionCategory = 'bug' | 'missed-requirement' | 'wrong-assumption' | 'spec-gap' | 'test-gap' | 'integration' | 'convention' | 'other';

/** An answered `ask_user` question of a change's session, or a decision recorded with `record_decision`. */
export interface LoggedQuestion {
  id: string;
  sessionId: string;
  sessionTitle: string;
  stage: string | null;
  ref: string | null;
  question: string;
  answer: string | null;
  askedAt: string;
  answeredAt: string | null;
  /** The settled decision, when it differs from the answer. */
  decision: { text: string; reason: string | null; at: string } | null;
}

/** A fix made after the first implementation (`record_correction`), for the retro. */
export interface LoggedCorrection {
  id: string;
  sessionId: string | null;
  stage: string | null;
  at: string;
  summary: string;
  cause: string;
  fix: string;
  category: CorrectionCategory;
  categoryLabel: string;
  noticedBy: 'user' | 'agent';
  files: string[];
}

/** The questions, decisions and corrections of a change, by step, with Markdown to copy. */
export interface ChangeLog {
  change: string;
  steps: Array<{ step: OpenSpecStep; questions: LoggedQuestion[]; markdown: string }>;
  corrections: LoggedCorrection[];
  correctionsMarkdown: string | null;
}

// ---------- OpenSpec Phase 5 parity (5.1 memory, 5.4 shipped stages) ----------

export type MemoryPriority = 'low' | 'normal' | 'high';

/** One note of an OpenSpec folder's agent memory (`memory_*` tools, the panel's Memory section). */
export interface AgentMemory {
  /** `M-` and six hex digits. */
  id: string;
  text: string;
  priority: MemoryPriority;
  /** Who wrote it last. */
  by: 'agent' | 'user';
  createdAt: string;
  updatedAt: string;
}

/** `GET /api/scopes/:id/openspec/memory`: the notes, highest priority first, with the limits. */
export interface AgentMemoryState {
  memories: AgentMemory[];
  max: number;
  maxText: number;
  priorities: MemoryPriority[];
}

// ---------- user memory: what the agents know about the person, across every folder ----------

export type UserNoteKind = 'preference' | 'style' | 'background';

/** One note about the user (`user_memory_*` tools, Settings > You). */
export interface UserNote {
  /** `U-` and six hex digits. */
  id: string;
  kind: UserNoteKind;
  text: string;
  /** Who wrote it last. */
  by: 'agent' | 'user';
  createdAt: string;
  updatedAt: string;
}

/** A word or phrase the user means something specific by (`glossary_set`). One entry per term. */
export interface GlossaryEntry {
  term: string;
  meaning: string;
  /** Other spellings that mean the same, so one entry covers them. */
  aliases: string[];
  by: 'agent' | 'user';
  createdAt: string;
  updatedAt: string;
}

/** The limits of the user memory: the defaults, overridden by `Settings.userMemory`. Global, never per folder. */
export interface UserMemoryLimits {
  maxNotes: number;
  maxNoteText: number;
  maxGlossary: number;
  maxMeaningText: number;
  /** The most characters of notes and glossary every session is shown when it opens. */
  maxInjectedChars: number;
}

/** What the user chose in Settings > You: any limit, and whether agents may write at all. */
export interface UserMemorySettings extends Partial<UserMemoryLimits> {
  /** `false` makes the memory read-only for agents (default `true`). */
  agentWrites?: boolean;
}

/** `GET /api/user-memory`: the notes (newest first), the glossary (A to Z), and the limits in force. */
export interface UserMemoryState {
  notes: UserNote[];
  glossary: GlossaryEntry[];
  kinds: UserNoteKind[];
  limits: UserMemoryLimits;
  defaults: UserMemoryLimits;
  /** The `[min, max]` each limit may take (what Settings > You offers). */
  ranges: Record<keyof UserMemoryLimits, [number, number]>;
  agentWrites: boolean;
  /** How many characters of it the next session is shown (at most `limits.maxInjectedChars`). */
  injectedChars: number;
}

/** A shell the Terminal tab can start (`GET /api/terminals/profiles`); the first is the default. */
export interface TerminalProfile {
  id: string;
  label: string;
}

/** One interactive terminal of a scope's Terminal tab. It lives in the engine, so it outlives the tab. */
export interface TerminalInfo {
  id: string;
  scopeId: string;
  title: string;
  profile: string;
  cwd: string;
  pid: number | null;
  createdAt: string;
  /** Set once the shell has exited; the terminal stays listed (and restartable) until it is closed. */
  exitCode: number | null;
}

/** `GET /api/terminals/profiles`. `available` is false where the native PTY module could not load. */
export interface TerminalProfiles {
  available: boolean;
  error: string | null;
  profiles: TerminalProfile[];
}

/** Engine → page over a terminal's WebSocket (`/terminals/:id`). */
export type TerminalServerMessage =
  | { type: 'output'; data: string }
  | { type: 'exit'; code: number }
  /** The terminal restarted: clear the screen before the new shell's output. */
  | { type: 'reset' };

/** Page → engine over a terminal's WebSocket. */
export type TerminalClientMessage =
  | { type: 'input'; data: string }
  | { type: 'resize'; cols: number; rows: number };

/**
 * Stage names that were renamed. A saved setting (its shipped-stage switch, stage choices) or a stored session written
 * under an old name still means the stage it is called now (`canonicalStageName`).
 */
export const RENAMED_STAGES: Readonly<Record<string, string>> = { 'Feature env': 'K8s env' };

/** The current name of a stage: its new name when `name` is an old one, else `name` itself. */
export const canonicalStageName = (name: string): string => RENAMED_STAGES[name] ?? name;

/**
 * A stage that ships with howlness and runs in every OpenSpec workspace unless the user turns it off
 * (`OpenSpecSettings.shippedStages`), such as SonarQube, which needs Docker.
 */
export interface ShippedStageInfo {
  name: string;
  step: OpenSpecStep;
  icon: string | null;
  check: boolean;
  description: string;
  /** What it needs on this machine, in a few words ("Docker"). */
  needs: string | null;
  /** On when the user has not switched it off (`shippedStages` has no entry for it). */
  defaultOn: boolean;
  enabled: boolean;
  /** A custom stage of the same name exists and runs instead. */
  replaced: boolean;
}

/** The OpenSpec version the store's skills were generated by. */
export interface OpenSpecStoreSkills {
  version: string | null;
  /** Only known to be at least `version` (the router skill of 2.2.0+). */
  minimum: boolean;
  source: 'skills' | 'recorded' | 'cli' | 'router' | null;
  versions: string[];
  router: boolean;
  hasSkills: boolean;
}

export interface OpenSpecVersions {
  cli: OpenSpecCliInfo | null;
  store: OpenSpecStoreSkills;
  /** The store's skills are older than the CLI on this machine. */
  behind: boolean;
}

/** `openspec version --json --check` and the versions on npm (asked for explicitly: it uses the network). */
export interface OpenSpecUpdateCheck {
  cli: { version: string | null; latest: string | null; updateAvailable: boolean; command: string | null; canUpdate: boolean; error: string | null };
  available: string[];
}

export interface OpenSpecUpdateResult {
  ok: boolean;
  output: string;
  versions: OpenSpecVersions;
}

/** `openspec archive <change> --json -y`. */
export interface QuickArchiveResult {
  ok: boolean;
  change: string;
  output: string;
  error: string | null;
}

export interface TaskTickResult {
  path: string;
  etag: string;
  taskList: TaskList;
}

export interface SpecRequirement {
  name: string;
  text: string;
}

export interface SpecSummary {
  id: string;
  path: string;
  requirements: number;
}

export interface SpecDetail extends SpecSummary {
  text: string;
  etag: string;
  items: SpecRequirement[];
}

export interface OpenSpecOverview {
  info: OpenSpecInfo;
  schema: OpenSpecSchemaInfo;
  changes: ChangeSummary[];
  archived: ChangeSummary[];
  specs: SpecSummary[];
  /** The branch the workspace's own folder is on right now; null when it is not in a git checkout. Read with the lists, so the two agree. */
  branch?: string | null;
}

export interface ValidationIssue {
  level: 'ERROR' | 'WARNING' | 'INFO' | string;
  path: string;
  message: string;
}

export interface ValidationItem {
  id: string;
  type: 'change' | 'spec' | string;
  valid: boolean;
  issues: ValidationIssue[];
}

export interface ValidationReport {
  /** True when the CLI ran and every item is valid. */
  ok: boolean;
  cli: OpenSpecCliInfo;
  /** The change that was validated, or null for `--all`. */
  change: string | null;
  items: ValidationItem[];
  totals: { items: number; passed: number; failed: number };
  /** The CLI is missing or its output could not be read. */
  error: string | null;
  /** How to install the CLI, when it is missing. */
  install: string | null;
}

export interface OpenSpecSaveResult {
  path: string;
  etag: string;
}

/** `openspec doctor --json`, reduced to what the UI shows. */
export interface OpenSpecDoctorReport {
  ok: boolean;
  cli: OpenSpecCliInfo;
  healthy: boolean | null;
  /** The root the CLI resolved and how (`nearest`, `store`, …). */
  root: string | null;
  source: string | null;
  storeId: string | null;
  issues: string[];
  error: string | null;
  install: string | null;
}

/**
 * The user's own notes for a repo/folder. Only the user writes them (there is no
 * agent-facing write tool); sessions can read them with `read_my_notes` and are
 * told they are background, not instructions.
 */
export interface ScopeNotes {
  scopeId: string;
  /** Markdown text the user wrote; empty when they have not started. */
  content: string;
  /** ISO time of the last save, or null when the notes are still empty. */
  updatedAt: string | null;
}

/**
 * A secret the user stored for their sessions. The value never crosses this
 * boundary: sessions get the name (as an environment variable of their shell
 * commands) and the UI only ever lists names.
 */
export interface SecretInfo {
  name: string;
  /** ISO time the value was last saved. */
  updatedAt: string;
}

export interface SecretsState {
  secrets: SecretInfo[];
  /** How many can be stored at once. */
  max: number;
  /** Where the values live, so the UI can say it plainly (never the values). */
  store: string;
}

export interface ScopeGitRepo {
  /** Session id owning this checkout, or null for the scope's own clone/folder. */
  sessionId: string | null;
  path: string;
  branch: string | null;
  upstream: string | null;
  defaultBranch: string | null;
  ahead: number;
  behind: number;
  changed: number;
  detached: boolean;
  unpublished: boolean;
  error?: string;
  pr: PullRequest | null;
  closedPr?: { number: number; state: string } | null;
  /** The GitHub repository of the checkout (the scope's, or the folder's `origin`), when known. */
  host?: string | null;
  repo?: string | null;
}

/** A branch a checkout can switch to (GET /api/scopes/:id/git/branches). */
export interface BranchOption {
  name: string;
  /** The checked-out branch. */
  current: boolean;
  /** Only on `origin`: switching creates a local branch that tracks it. */
  remoteOnly: boolean;
}

/** The answer of POST /api/scopes/:id/git/checkout. A failed switch starts a session to resolve it with the user. */
export type CheckoutResult =
  | { ok: true; branch: string }
  | { ok: false; error: string; session: SessionSummary };

/** One message of a pull request comment thread. */
export interface PrCommentMessage {
  author: string;
  /** The person's name on GitHub, when known: shown instead of `author` (a login can be an internal code). */
  authorName?: string | null;
  bot: boolean;
  body: string;
  createdAt: string | null;
  url: string | null;
}

/** A review comment of a checkout's pull request, as the Source control tab lists it. */
export interface PrCommentItem {
  /** GraphQL node id: the thread's for an inline thread (what resolving takes), the comment's for a general one. */
  id: string;
  /** #1, #2… in the order the comments were written. */
  n: number;
  kind: 'thread' | 'general';
  /** REST id of the root comment: a reply to a thread goes under it. */
  commentId: number | null;
  path: string | null;
  line: number | null;
  /** Later commits moved the code the comment points at. */
  outdated: boolean;
  resolved: boolean;
  author: string;
  /** The person's name on GitHub, when known: shown instead of `author`. */
  authorName?: string | null;
  bot: boolean;
  body: string;
  createdAt: string | null;
  url: string | null;
  diffHunk: string;
  messages: PrCommentMessage[];
  /** Why it counts as handled on GitHub (resolved, or the PR author wrote last), or null while it is open. */
  handledBy: 'dismissed' | 'resolved' | 'author-reply' | 'own' | null;
  /** The user's mark (or the Addressed check's), shared with PR Reviews; null when the comment has no mark. */
  addressed?: AddressedVerdict | null;
}

export interface PrComments {
  pr: { host: string; repo: string; number: number; title: string; url: string; author: string | null; state: string };
  viewer: string | null;
  items: PrCommentItem[];
  /** False when GitHub had more pages than were read. */
  complete: boolean;
}

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  draft: boolean;
  state: string;
  headRef?: string;
  baseRef?: string;
  checks?: { passing: number; failing: number; pending: number };
  comments?: number;
  unresolved?: number;
  /** Who opened it: `name` is their GitHub profile name, null when they set none; absent when the list did not ask for it. */
  author?: { login: string; name?: string | null };
  /** Unique reviewers whose latest decisive review is an active approval; absent when reviews were not loaded. */
  approvers?: { login: string; name?: string | null }[];
  /** Whether at least one review comment is still open by Source control's rules. */
  hasOpenComments?: boolean;
  /** Merging it would conflict with its base. Absent when GitHub says it merges cleanly, and when it has not worked
   *  that out yet (it computes mergeability lazily, so a fresh read often answers UNKNOWN). */
  conflict?: boolean;
  review?: 'approved' | 'changes_requested' | 'pending' | null;
}

export interface ChangeGitColumn {
  name: string;
  /** The target's owner/repo, even when the change has no local checkout. */
  remoteRepo: string | null;
  self: boolean;
  scopeId: string | null;
  dir: string | null;
  note: string | null;
  repo: ScopeGitRepo | null;
  pr: PullRequest | null;
}

/** What the hover card of a pull-request chip shows (`GET /api/scopes/:id/refs/pr`). */
export interface PrRefInfo {
  host: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  /** GitHub's own state: OPEN, CLOSED or MERGED. */
  state: string;
  draft: boolean;
  checks?: { passing: number; failing: number; pending: number };
  /** Merging it would conflict with its base; absent when it merges cleanly or GitHub has not worked it out yet. */
  conflict?: boolean;
  review?: 'approved' | 'changes_requested' | 'pending' | null;
}

/** What a Jira chip's hover card and the New change dialog show, read from Jira (`GET /api/refs/jira?key=`). */
export interface JiraRefInfo {
  key: string;
  title: string;
  /** The workflow status name, when Jira gave one. */
  status?: string;
  /** Acceptance criteria as plain text (rich text flattened), or null when the issue has none. */
  acceptanceCriteria: string | null;
  /** The issue description as plain text, when Jira gave one. */
  description?: string | null;
  url: string;
}

/** What the hover card of a task chip shows (`GET /api/scopes/:id/openspec/changes/:change/tasks/:task`). */
export interface TaskRefInfo {
  change: string;
  /** The number as written in tasks.md (`10.3`). */
  id: string;
  text: string;
  done: boolean;
  section: string;
  /** 1-based line in tasks.md. */
  line: number;
  /** Path of tasks.md relative to the OpenSpec root. */
  path: string;
  /** Path of tasks.md relative to the folder the Files tab shows; null when it lies outside that folder. */
  filePath: string | null;
}

export type SessionKind = 'work' | 'workspace-master' | 'temporary' | 'review';

/**
 * Stored values a rename replaced: a session kind, message origin or preset id saved under an old name still means
 * the session or message it names now. Read through `canonicalSessionValue`; new writes use the current names.
 */
export const RENAMED_SESSION_VALUES: Readonly<Record<string, string>> = { orchestrator: 'workspace-master' };

/** The current name of a stored session kind, message origin or preset id (see `RENAMED_SESSION_VALUES`). */
export const canonicalSessionValue = (value: string): string => RENAMED_SESSION_VALUES[value] ?? value;

/**
 * Where a message that the user did not type came from: a Workspace Master or another session (message_session), the app
 * itself (a report on a session that ended its turn), a review, or a resend of the user's own message. `internal` is
 * howlness steering its own agent (the stale-plan nudge, a leaked tool call): the chat hides it and the turn it starts.
 */
export type MessageOrigin = 'workspace-master' | 'session' | 'app' | 'internal' | 'review' | 'resend' | 'hook';

/** A reply that acknowledges an app notification without anything to tell the user. */
export const QUIET_REPLY = 'NO_REPLY';
export const isQuietReply = (text: string): boolean => /^[\s`*_"'.-]*NO_REPLY[\s`*_"'.]*$/i.test(text);

/**
 * The session behind a message another session wrote (or, for an app report, the session it is about). Structured, so
 * the transcript can name and link it instead of parsing the text.
 */
export interface MessageSender {
  sessionId: string;
  title: string;
  emoji?: string | null;
  kind?: SessionKind;
  /** Set when the message is about a background command of the session itself; `title` is then the command's name. */
  commandId?: string;
}
export type SessionContactReason = 'waiting' | 'question' | 'unread' | 'failed' | 'retrying';
export interface SessionContact {
  /** The lead session it is in contact with. */
  with: string;
  reason: SessionContactReason;
}
/** What a blocking wait (wait_for_session) waits for. */
export type SessionWaitUntil = 'idle' | 'turn_end' | 'text';
/**
 * Set while a session holds its turn on another one (wait_for_session): no other tool runs and the user cannot send
 * anything until it ends, so the app says what it is waiting for and why instead of showing a plain "Working".
 */
export interface SessionWait {
  /** The session it blocks on. */
  sessionId: string;
  title: string;
  /** The condition: the session is idle, ends a turn, or writes a text. */
  until: SessionWaitUntil;
  /** Why the agent blocks, when it gave one (a wait above the tool's threshold must). */
  reason?: string;
  /** When it started blocking. */
  since: string;
}
export type SessionState = 'idle' | 'running' | 'needs' | 'error' | 'interrupted';
/** How freely the agent works: autopilot rarely stops, normal is the default and questions everything unclear. */
export type SessionMode = 'autopilot' | 'normal';

export type ContextTier = 'default' | 'long_context';
/** A context size kept in Settings: a tier on Copilot, a token cap on PI (null is the model's maximum). A missing field is no choice. */
export interface ContextSetting {
  contextTier?: ContextTier;
  contextLimit?: number | null;
}
export interface ContextOption {
  value: ContextTier;
  name: string;
}

export interface SessionSummary {
  id: string;
  scopeId: string;
  title: string;
  /** The one emoji the session is shown with, before its name. */
  emoji?: string;
  kind: SessionKind;
  state: SessionState;
  /**
   * Set while a run of this session was stopped on purpose and never finished: `user` for Stop, `apply-now` for the
   * Apply now pill, whose stop is the app's own and continues at once — a deliberate stop must not read as a crash.
   * Absent on an interrupted session the engine itself lost (a restart or a crash mid-turn).
   */
  stoppedBy?: 'user' | 'apply-now' | null;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
  /** Who archived it: `user` (the app), `agent` (archive_sessions), or `system:<rule>`. Absent on records written before this. */
  archivedWhy?: string | null;
  branch?: string | null;
  worktree?: string | null;
  cwd: string;
  /** The agent loop behind this session; absent on records written before backends existed. */
  backend?: BackendId;
  model?: string | null;
  /** A model picked mid-turn for the next prompt only; the running turn keeps its own. */
  pendingModel?: string | null;
  /** Settings picked while a turn was running: they take effect on the next turn (or with Apply now). */
  pendingConfig?: PendingConfigField[];
  /** When the first of those picks was made. */
  pendingSince?: string;
  thinking?: string | null;
  /** PI token cap; null uses the model's full window. */
  contextLimit?: number | null;
  /** Copilot's per-session context tier and currently advertised choices. */
  contextTier?: ContextTier | null;
  contextOptions?: ContextOption[];
  /** Absent on records written before modes existed, which behave as `normal`. */
  mode?: SessionMode;
  presetId?: string | null;
  presetName?: string | null;
  skills?: string[];
  /** Every skill this session has used, in the order it first used them. */
  skillsUsed?: string[];
  /** The CLI tools (kubectl, gh, …) this session ran, once each: the chip counts them with the skills and MCP servers. */
  cliUsed?: string[];
  /** The MCP servers whose tools this session called, once each. */
  mcpUsed?: string[];
  costUsd: number;
  tokens: number;
  /** GitHub Copilot AI credits this session has spent, when the backend reports them. */
  credits?: number | null;
  /** This session's tool-approval mode; absent means the global setting decides. */
  approvals?: ApprovalMode | null;
  /** Smart compact (ADR-0096): the engine starts a fresh model context, or trims old tool output, when that costs less than going on. Off only when false. */
  smartCompact?: boolean;
  /** Where untrusted content entered this session; the header shows a quiet marker while it is set. */
  taintedBy?: string[];
  parentId?: string | null;
  /** For a hook's hidden run: the session the hook ran for. The rail draws the run where that session is. */
  hookOf?: string | null;
  /** Set on the hidden session an agentic hook runs in (with or without a session it ran for): the rail never lists it. */
  hookRun?: true;
  /** Set on a side chat (ADR-0058): the session it was asked beside. It is never listed or counted, only shown in the side panel. */
  sideOf?: string;
  /** For workspace-master-started sessions, and the session a hand-off continued. */
  launchedBy?: string | null;
  /** "Continue on another backend/model": the session this one continues (its first prompt is the hand-off). */
  continuedFrom?: string | null;
  /** Set on a local row whose chat lives on the shared server: the shared session id. The row opens that session. */
  sharedId?: string | null;
  /** For review sessions. */
  reviewId?: string | null;
  /** For the session that compares the pull requests of one Jira item (ADR-0065): the review group it belongs to. */
  groupId?: string | null;
  /**
   * A question or a tool approval waits for the user. `awaitsApproval` says which, so the rail can mark a permission
   * request with the shield and a question with the question mark.
   */
  hasQuestions?: boolean;
  awaitsApproval?: boolean;
  /** When the open question was asked of another session (a launched session's parent), which one answers it. */
  questionFor?: MessageSender | null;
  /**
   * Set while this session is in active communication with the lead (Workspace Master / Change Master) that started or
   * messaged it: the lead waits on it, a question is open for the lead, or a message between them is still unread.
   * Absent when none remain.
   */
  contact?: SessionContact | null;
  /** Set while this session's turn is held by a wait on another one (wait_for_session). Absent when it does not wait. */
  waiting?: SessionWait | null;
  /** Set while the engine retries this session after a transient error, or after a failure was handed to a lead. */
  recovery?: SessionRecovery | null;
  temporary?: boolean;
  subagentsRunning?: number;
  /** Messages queued for this session while it works. */
  queued?: number;
  /** The session's goal status, when it has one. */
  goalStatus?: GoalStatus | null;
  /** Todo progress, for the "2/5" badge. */
  todosDone?: number;
  todosTotal?: number;
  /** Set on sessions started for an OpenSpec change (features/openspec). */
  openspec?: OpenSpecSessionTag | null;
  /** When the last turn ended (done, stopped or failed); `updatedAt` also moves on a rename or an archive. */
  lastTurnEndedAt?: string | null;
  /** The Workspace Master that last sent this session a message (`message_session`), and when. */
  messagedBy?: string | null;
  messagedAt?: string | null;
  /** The final message of the last finished turn, on one line and cut short ("Finished · …"). */
  lastResult?: string | null;
  /** Workspace Masters: when the user last wrote to it, so its launched list shows that request's sessions. */
  requestAt?: string | null;
  /** On-request MCP servers attached to this session (`McpServerConfig.onRequest`). */
  mcp?: string[];
}

export interface ModelInfo {
  provider: string;
  id: string;
  name: string;
  /** The window in tokens. On Copilot it is the default tier's, when the CLI told us. */
  contextWindow: number | null;
  /**
   * Copilot only: the window of each context tier the model offers, as the CLI advertises them (rounded to three
   * digits, like "936K"). `{}` means the model was checked and has no tier choice; missing means not checked yet.
   */
  contextSizes?: Partial<Record<ContextTier, number>>;
  maxTokens: number | null;
  reasoning: boolean;
  thinkingLevels: string[];
  pricing: { input: number; output: number; cacheRead: number; cacheWrite: number } | null;
  /** Copilot billing multiplier, e.g. "1x" or "0.33x" (Copilot models only). */
  copilotUsage?: string | null;
  /** Copilot price class: low, medium, high (Copilot models only). */
  copilotPriceCategory?: string | null;
}

/** Where a skill or agent definition comes from. */
export type AssetOrigin = 'builtin' | 'user' | 'project' | 'copilot' | 'plugin';

/** The three kinds of resource the Configure tab manages. */
export type ResourceKind = 'skill' | 'agent' | 'mcp';

/** `POST /api/resources/toggle`: turn resources on or off without deleting them. */
/** POST /api/sessions/:id/handoff: continue the session in a new one on another backend or model. */
export interface HandoffRequest {
  backend: BackendId;
  /** The model on that backend (`provider/id`, or `copilot/id`); unset uses the backend's default. */
  model?: string | null;
}

/**
 * A portable copy of one session's visible history (GET /api/sessions/:id/export, POST /api/sessions/import): the
 * conversation as the chat shows it, without any machine-local resume state. The attachments it names travel
 * separately (their bytes are uploaded on the target side and passed as refs to the import).
 */
export interface SessionBundle {
  version: 1;
  title: string;
  emoji?: string;
  backend: BackendId;
  model: string | null;
  thinking: string;
  presetId: string;
  skills: string[];
  mode: SessionMode;
  approvals: ApprovalMode | null;
  contextLimit: number | null;
  contextTier: ContextTier | null;
  createdAt: string;
  updatedAt: string;
  items: TimelineItem[];
  plan: SessionPlan;
  questions: Question[];
  secrets: SecretRequest[];
  subagents: SubagentInfo[];
  /** Every attachment the items and answers refer to, in the ids the exported session uses. */
  attachments: AttachmentRef[];
  /** What the session spent and used so far, so the copy's header starts where the original was. */
  stats: {
    costUsd: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    credits?: number;
  };
}

/** POST /api/sessions/import: create a session here from a bundle and the attachments uploaded for it. */
export interface SessionImportRequest {
  bundle: SessionBundle;
  /** The exported attachments, uploaded here, in the same order as `bundle.attachments`. */
  attachments: AttachmentRef[];
  /** Optional caller-chosen id for the new session. */
  sessionId?: string;
}

export interface SessionImportResult {
  session: SessionSummary;
}

/** POST /api/sessions/:id/side-chat: a fork of the session's chat (the default), or a blank one with no history. */
export interface SideChatRequest {
  blank?: boolean;
}

export interface SideChatResult {
  session: SessionSummary;
}

export interface HandoffResult {
  /** The new session; it is already running its first turn on the hand-off summary. */
  session: SessionSummary;
  /** How the summary was written: a model reference, or null when howlness assembled it without a model. */
  summarisedBy: string | null;
  /** Why no model wrote the summary, when one was tried and failed. */
  summaryError?: string | null;
}

/**
 * POST /api/sessions/:id/backend: move this same session to the other backend, in place. The id, its transcript, its plan,
 * artifacts and totals stay; its next turn runs on the target backend, primed with the chat it did not see.
 */
export interface BackendSwitchRequest {
  backend: BackendId;
  /** The model on that backend (`provider/id`, or `copilot/id`); unset uses what that backend last ran, else its default. */
  model?: string | null;
}

export interface BackendSwitchResult {
  /** The same session, now on the target backend. */
  session: SessionSummary;
  /** The model it runs on from now on. */
  model: string | null;
  /** What it was on before, so the caller can say what happened. */
  previous: { backend: BackendId; model: string | null };
}

export interface ResourceToggleRequest {
  kind: ResourceKind;
  /** Ids to flip (skill name, agent id, MCP server name). Ignored when `all` is set. */
  ids?: string[];
  /** Flip every resource of `kind` that comes from `origin` (the "all Copilot skills" switch). */
  all?: boolean;
  origin?: AssetOrigin;
  disabled: boolean;
  /** The folder the lists are resolved for. */
  cwd?: string;
}

export interface ResourceToggleResult {
  kind: ResourceKind;
  /** Ids whose state changed. Builtins are never listed here. */
  changed: string[];
  /** Ids refused (builtin) or not found. */
  skipped: string[];
}

/** What the engine found of the GitHub Copilot CLI's own folder (`~/.copilot`, or `COPILOT_HOME`). */
export interface CopilotResourceStatus {
  found: boolean;
  home: string;
  skills: number;
  agents: number;
  mcp: number;
}

/** One skill or MCP server as the Copilot CLI itself lists it (`copilot skill list`, `copilot mcp list`). */
export interface CopilotCliResource {
  name: string;
  /** The CLI's group: `personal-copilot`, `plugin`, `builtin`, `user`, `workspace`, ... */
  source: string;
  /** Human label for the group, e.g. `Plugin · token-core`. */
  group: string;
  /** Skill folder, or the MCP server's command or URL. */
  detail: string | null;
  /** The CLI's own switch. For a `definedOff` server, on means howlness sessions start it. */
  enabled: boolean;
  /**
   * Its definition (usually a plugin's `.mcp.json`) sets `"disabled": true`: plain Copilot CLI and app sessions never
   * start it, but howlness sessions do when the switch is on. A short note for the user; present only then.
   */
  definedOff?: string;
  /** A skill file the user changed from howlness. */
  edit?: ResourceEditState;
  /**
   * A file-backed skill (plugin, personal) howlness can read, so it can be marked persistent. Absent for the CLI's
   * built-in skills, which live inside the CLI package, and for a skill whose file cannot be read.
   */
  persistable?: true;
  /** The persistent mark here: this workspace's own answer when the request names one, else the app-wide mark. */
  persistent?: boolean;
  /** Set when the request names a workspace: what every workspace say, and whether this one overrides it. */
  persistentInherited?: boolean;
  persistentOverride?: boolean;
}

/** `GET /api/copilot/cli-resources`: the Copilot CLI's own inventory. */
export interface CopilotCliResources {
  available: boolean;
  /** Why the inventory is empty (CLI missing, or a command failed). */
  error: string | null;
  skills: CopilotCliResource[];
  mcp: CopilotCliResource[];
}

/** `POST /api/copilot/cli-resources/toggle`: enable or disable in the Copilot CLI itself. */
export interface CopilotCliToggleRequest {
  kind: 'skill' | 'mcp';
  names: string[];
  enabled: boolean;
  cwd?: string;
}

export interface CopilotCliToggleResult {
  kind: 'skill' | 'mcp';
  changed: string[];
  /** Names the CLI refused, with its message. */
  failed: Array<{ name: string; error: string }>;
}

/** One file of a bulk upload: its path inside the picked folder or zip, and its text. */
export interface BulkItem {
  relPath: string;
  content: string;
}

/** `POST /api/skills/bulk` and `POST /api/agents/bulk`. */
export interface BulkInstallRequest {
  items: BulkItem[];
  target?: 'user' | 'project';
  cwd?: string;
  /** Replace resources that already exist (without it they come back as `conflict`). */
  overwrite?: boolean;
  /** Check everything and report what would happen, writing nothing. */
  dryRun?: boolean;
}

export type BulkStatus = 'added' | 'replaced' | 'conflict' | 'invalid';

/** What happened to one resource in a bulk install or import. */
export interface BulkOutcome {
  /** Skill name, agent id or MCP server name (the file name when it could not be read). */
  name: string;
  status: BulkStatus;
  description?: string;
  path?: string;
  /** Number of files written for a skill folder. */
  files?: number;
  error?: string;
}

export interface BulkInstallResult {
  dryRun: boolean;
  outcomes: BulkOutcome[];
}

/** `POST /api/mcp/import` with several JSON documents (pasted text or picked files). */
export interface McpBulkImportRequest {
  jsons: string[];
  target?: 'user' | 'project';
  cwd?: string;
  overwrite?: boolean;
  dryRun?: boolean;
  /** Import only these names from the documents. */
  onlyNames?: string[];
}

/** `POST /api/copilot/import`: copy one kind of resource out of the Copilot CLI folder into the howlness library. */
export type CopilotImportKind = 'mcp' | 'skills' | 'agents';

export interface CopilotImportRequest {
  kind: CopilotImportKind;
  /** Replace resources that already exist in the library (without it they come back as `conflict`). */
  overwrite?: boolean;
}

/** `GET /api/copilot/app`: whether the Copilot desktop app (not the CLI) is installed on this machine. */
export interface CopilotAppStatus {
  installed: boolean;
}

export interface CopilotAppSession {
  id: string;
  title: string;
  createdAt: string | null;
  updatedAt: string | null;
  /** Already copied into howlness: importing again would make a duplicate. */
  imported: boolean;
}

/** A folder that shows in the Copilot desktop app's sidebar, with the sessions it holds. */
export interface CopilotAppFolder {
  path: string;
  label: string;
  /** The folder is still on disk; one that is gone cannot be added as a workspace. */
  exists: boolean;
  sessions: CopilotAppSession[];
}

/** `GET /api/copilot/app/sessions` */
export interface CopilotAppSessions {
  folders: CopilotAppFolder[];
}

/** `POST /api/copilot/app/import`: independent copies of these Copilot app sessions, grouped under their folders. */
export interface CopilotAppImportRequest {
  sessionIds: string[];
}

export interface CopilotAppImportOutcome {
  /** The Copilot app session that was copied. */
  sourceId: string;
  /** The new howlness session; absent when the copy failed. */
  sessionId?: string;
  scopeId?: string;
  error?: string;
}

export interface CopilotAppImportResult {
  outcomes: CopilotAppImportOutcome[];
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  builtin?: boolean;
  model?: string | null;
  thinking?: string | null;
  /** Appended to the system prompt for sessions using this preset. */
  systemPromptAppend?: string;
  /** Tool names to enable (built-ins + ours). Empty = defaults. */
  tools?: string[];
  excludeTools?: string[];
  skills?: string[];
  /** Instructions guiding the agent to delegate through the task tool. */
  delegate?: boolean;
  hidden?: boolean;
  color?: string;
  /** Where the definition comes from: shipped with howlness, installed by the user, or read from the folder. */
  origin?: AssetOrigin;
  /** The `.agent.md` file behind the agent, when it has one. */
  path?: string | null;
  /** Whether the definition can be edited in place (builtins are edited through a user copy). */
  editable?: boolean;
  /** True when a user copy replaces the howlness version of the same id. */
  overridesBuiltin?: boolean;
  /** The user changed a howlness or Copilot agent: whether it can be reverted or an edit restored. */
  edit?: ResourceEditState;
  /** On-request MCP servers (`McpServerConfig.onRequest`) its sessions get, by name. */
  mcp?: string[];
  /** Switched off in Configure: still listed, but not offered to new sessions. */
  disabled?: boolean;
}

export interface SkillInfo {
  name: string;
  description: string;
  /** Human label for the origin, e.g. "Howlness" or ".github/skills". */
  source: string;
  path: string;
  origin: AssetOrigin;
  /** Whether the skill can be edited (builtins are edited through a user copy). */
  editable: boolean;
  /** True when a user copy replaces the howlness version of the same name. */
  overridesBuiltin?: boolean;
  /** Switched off in Configure: still listed, but not loaded into sessions. */
  disabled?: boolean;
  /** A built-in that ships switched off: the user turns it on in Configure. */
  optIn?: boolean;
  /**
   * Marked persistent: a session that reads this skill keeps its instructions word for word across compactions and
   * context refreshes. In a scoped list this is what the workspace comes to; in the app-wide list, Configure's mark.
   */
  persistent?: boolean;
  /** The user changed a howlness or Copilot skill: whether it can be reverted or an edit restored. */
  edit?: ResourceEditState;
}

/** `POST /api/skills/persistent`: mark skills persistent (or not) in Configure. */
export interface SkillPersistentRequest {
  ids: string[];
  origin: AssetOrigin;
  persistent: boolean;
  /** The folder the lists are resolved for. */
  cwd?: string;
}

export interface SkillPersistentResult {
  /** Ids whose mark changed. */
  changed: string[];
  /** Ids that are not a skill here. */
  skipped: string[];
}

/**
 * A resource the user edited that is not theirs: a howlness builtin (kept as their copy) or a Copilot file (changed in
 * place). "Revert to original" puts the original back and keeps the edit, so "Restore my edit" can bring it back until
 * the next save.
 */
export interface ResourceEditState {
  /** It differs from the original. */
  edited: boolean;
  /** A revert kept the user's edit: it can be written back. */
  canRestore: boolean;
  /** A plugin update replaced the file; howlness put the user's edit back on top. Reverting takes the plugin's version. */
  upstreamUpdated?: boolean;
}

/** `GET /api/edits/file?path=`: a Copilot file (a plugin skill, say) opened in the editor. */
export interface TrackedFileContent {
  path: string;
  content: string;
  /** Files outside the Copilot home (its built-in skills) are shown, never written. */
  readOnly: boolean;
  edit?: ResourceEditState;
}

/** One moment a session used a skill. */
export interface SkillUse {
  /** When it was picked for the session, or when the agent opened its file. */
  at: string;
  name: string;
  /** `picked` = chosen for the session (its body is in every turn's prompt); `read` = opened from disk. */
  how: 'picked' | 'read';
  /** The skill file the agent opened, when how = read. */
  path?: string;
}

/**
 * One kind of thing a session used, summed up: a CLI tool's command group (kubectl get) with the mode that applied and
 * whether it was allowed or refused, or one MCP server. Calls are folded into one entry, so the record stays small
 * however long the session runs.
 */
export interface UsageEntry {
  /** `kubectl`, `gh`… for a CLI tool; the server's name for an MCP server. */
  name: string;
  /** The command group (`get`, `pr view`) of a CLI tool; the last tool called of an MCP server. */
  detail: string;
  /** The CLI tool's mode when the command ran: what decided whether it was allowed. */
  mode?: import('./cli-tools.js').CliToolMode;
  /** CLI only: the command passed the tool's mode, or was refused by it. */
  outcome?: 'allowed' | 'refused';
  /** The first and the last call, ISO. */
  first: string;
  last: string;
  count: number;
}

/** What a session used besides its own tools: skills, CLI tools and MCP servers, each with when and how often. */
export interface SessionUsage {
  skills: SkillUse[];
  cli: UsageEntry[];
  mcp: UsageEntry[];
}

/** A session's skill history, with the current location of each skill. */
export interface SessionSkills {
  uses: SkillUse[];
  /** Where each used skill lives now (a skill can be deleted from disk since). */
  skills: SkillInfo[];
}

/** The editable body of a skill or agent, plus where it lives. */
export interface AssetContent {
  kind: 'skill' | 'agent';
  name: string;
  origin: AssetOrigin;
  path: string | null;
  content: string;
  editable: boolean;
  overridesBuiltin?: boolean;
  edit?: ResourceEditState;
}

export interface AssetInstallRequest {
  url: string;
  /** Install into the user's library (default) or into the active folder. */
  target?: 'user' | 'project';
  /** The folder/repo cwd for a project install. */
  cwd?: string;
  /** Replace an existing file with the same name. */
  overwrite?: boolean;
}

export interface AssetInstallResult {
  kind: 'skill' | 'agent';
  name: string;
  origin: AssetOrigin;
  path: string;
  replaced: boolean;
}

/** MCP servers configured by the user, the folder, Copilot's file or an installed Copilot plugin. */
export type McpOrigin = 'user' | 'project' | 'copilot' | 'plugin';
export type McpTransport = 'stdio' | 'http';
export type McpExposure = 'direct' | 'deferred' | 'codemode' | 'hidden';

export interface McpServerConfig {
  /** GitHub writes `local`; PI writes `stdio`. Both are accepted. */
  type?: 'local' | 'stdio' | 'http' | 'streamable-http' | 'sse';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  /** GitHub's tool allow list: `["*"]` means all. */
  tools?: string[];
  enabled?: boolean;
  description?: string;
  /** Seconds, like PI. A GitHub value above 1000 is read as milliseconds. */
  timeout?: number;
  exposure?: McpExposure;
  toolExposure?: Record<string, McpExposure>;
  oauth?: Record<string, unknown>;
  auth?: Record<string, unknown>;
  /**
   * Attached only to sessions that ask for it by name (a preset's or an
   * OpenSpec stage's `mcp` list), never to every session.
   */
  onRequest?: boolean;
  /** Tools of this server no session may call: hidden from PI sessions, refused for Copilot CLI sessions. */
  disabledTools?: string[];
  [key: string]: unknown;
}

export interface McpServerInfo {
  name: string;
  origin: McpOrigin;
  /** The mcp.json file that defines it. */
  source: string;
  /** Effective enabled state: a project entry is only enabled after it is trusted. */
  enabled: boolean;
  /** User entries are always trusted; a project or plugin entry is trusted explicitly. */
  trusted: boolean;
  transport: McpTransport;
  /** `npx -y @modelcontextprotocol/server-filesystem .` or the URL. */
  summary: string;
  tools: string[];
  exposure: McpExposure;
  config: McpServerConfig;
  /** Only sessions that ask for it get it (`McpServerConfig.onRequest`). */
  onRequest?: boolean;
  disabledTools?: string[];
  /** Switched off in Configure (not in the server's own file); `enabled` is already false then. */
  disabled?: boolean;
  /** Set when a howlness preset installed it: the preset's id. Listed under Howlness. */
  preset?: string;
  /** The installed Copilot plugin that declares it, when it comes from one. Listed under `Plugin · <plugin>`. */
  plugin?: string;
  /** The plugin ships it switched off (`disabled: true`); howlness can still switch it on explicitly. */
  definedOff?: boolean;
  /** A Copilot entry or a preset the user changed: whether it can be reverted or an edit restored. */
  edit?: ResourceEditState;
}

/** A one-click MCP server howlness can install and configure (`GET /api/mcp-presets`). */
export interface McpPresetInfo {
  id: string;
  name: string;
  description: string;
  /** The pinned version it starts (Jira) or downloads on first use (Kubernetes through npx). */
  version: string;
  /** What starts the server is on disk: its launcher on PATH (uvx, npx), or the override binary. */
  installed: boolean;
  /** The user's mcp.json has the entry. */
  configured: boolean;
  binary: string | null;
  /** Tools it never lets a session call. */
  disabledTools: string[];
  /** The kubeconfig file it is given, when one is picked. */
  kubeconfig: string | null;
  /** Why it cannot be installed here (its launcher is missing, a setting is unset), or null. */
  unavailable: string | null;
}

export interface McpPresetInstallResult {
  preset: McpPresetInfo;
  server: McpServerInfo;
}

export interface McpServerInput {
  name: string;
  config: McpServerConfig;
  target?: 'user' | 'project';
  cwd?: string;
  /** Written by a howlness preset's install: the entry becomes the original "Revert to original" goes back to. */
  preset?: string;
}

export interface McpTestResult {
  ok: boolean;
  tools: Array<{ name: string; description?: string }>;
  server?: { name: string; version: string } | null;
  error?: string;
}


export interface AttachmentRef {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: 'image' | 'text' | 'document';
  extractedChars?: number;
  note?: string;
  /** This attachment's number in its session (#1, #2, …): given once, kept for the life of the session. */
  number?: number;
}

export interface QuestionChoice {
  label: string;
  description?: string;
}

export interface Question {
  id: string;
  sessionId: string;
  ref: string;
  question: string;
  context?: string;
  choices: QuestionChoice[];
  allowFreeform: boolean;
  /** Several choices may apply: the card shows checkboxes, and the answer lists every one picked. */
  multiple?: boolean;
  /**
   * The choice the agent recommends, by index. Absent means the first choice (ask_user asks agents to put
   * their recommendation first); null means the agent recommended none, so the card marks none.
   */
  recommended?: number | null;
  createdAt: string;
  answeredAt?: string | null;
  answer?: string | null;
  /**
   * The session that was asked instead of the user: a session launched by another
   * session asks the one that started it (ask_user with ask="parent"). Absent means
   * the user, who can answer it either way.
   */
  askedOf?: MessageSender | null;
  /** Who answered it, when that was a session rather than the user. */
  answeredBy?: MessageSender | null;
  /** Set when the turn was stopped before an answer: the question no longer waits. */
  dismissedAt?: string | null;
  /** Files (images included) the user attached to the answer. */
  answerAttachments?: AttachmentRef[];
  /**
   * The ask_user call asked several questions (up to four) and the user answers them one
   * by one in a wizard. Every question of that call carries the same id; a lone question
   * has none, so a question without a batch is a batch of one.
   */
  batchId?: string | null;
  /** This question's place in its batch (1-based) and how many the batch has. */
  batchIndex?: number | null;
  batchTotal?: number | null;
  /** What the user has typed for it and not submitted yet, so the wizard survives a reload. */
  draftAnswer?: string | null;
  draftAttachments?: AttachmentRef[];
}

/** One answer of a question batch, as the wizard records it while the user moves through it. */
export interface QuestionAnswer {
  questionId: string;
  answer: string;
  attachments?: AttachmentRef[];
}

/** One secret a session asks the user for: the name it is stored under and what it is for. */
export interface SecretAsk {
  /** The workspace secret name, as an environment variable (for example `E2E_TEST_PASSWORD`). */
  name: string;
  /** What the secret is for, in the agent's words. */
  description: string;
  /** Set when the workspace already has a secret of this name: when it was last saved. The value never travels here. */
  existingAt?: string | null;
}

/**
 * A request from a session for one or more workspace secrets (the `ask_user_secret` tool).
 * A request never holds a value: the user types them in the card, the engine stores them
 * in the workspace's secrets, and only the names come back to the agent.
 */
export interface SecretRequest {
  id: string;
  sessionId: string;
  ref: string;
  entries: SecretAsk[];
  createdAt: string;
  answeredAt?: string | null;
  dismissedAt?: string | null;
  /** Names now available in the workspace's secrets (saved, or already there and kept). Never values. */
  saved?: string[];
  /** Names the user left without a value. */
  skipped?: string[];
}

export type ApprovalDecision = 'allow_once' | 'allow_session' | 'allow_always' | 'deny';

export interface Approval {
  id: string;
  sessionId: string;
  runId: string;
  callId: string;
  toolName: string;
  title: string;
  args: unknown;
  reason?: string;
  createdAt: string;
  decision?: ApprovalDecision | null;
}

export interface NextStepItem {
  label: string;
  /** One sentence saying what the step will do and where it runs, shown under the label. */
  hint?: string;
  /** Steps that share a group are options of one decision: picking one clears its siblings. */
  group?: string;
  /** What the step does, in words (the tooltip); for a typed `action` it is derived from it. */
  prompt: string;
  /** Older steps: a free prompt run here, in a new session, or a link. New ones carry an `action`. */
  kind?: 'session' | 'here' | 'open';
  target?: string;
  /** A typed, validated action from the registry in `next-actions.ts`; wins over `kind`. */
  action?: import('./next-actions.js').NextAction;
}

/** An image a tool returned (a ui_screenshot, or a read of an image file). */
export interface ToolImage {
  id: string;
  name: string;
}

/** A setting of a session that changed: the trace the thread keeps of it. */
export type ConfigField = 'model' | 'effort' | 'context' | 'mode' | 'preset' | 'skills' | 'approvals';

/** One setting of a session that changed: the trace the thread keeps of it. */
export interface ConfigChange {
  field: ConfigField;
  from: string | null;
  to: string;
  /** false: the running turn keeps the old value and the new one applies from the next prompt. */
  applied: boolean;
}

/** A field picked during a running turn: recorded, but only in force from the next prompt. */
export type PendingConfigField = 'mode' | 'preset' | 'skills' | 'approvals' | 'context';

/** The settings one request actually ran with, as the engine had them when it sent it. */
export interface RequestSettings {
  /** The model that answered, as `provider/id`. */
  model?: string | null;
  /** PI's reasoning effort (or the effort the Copilot CLI resolved to). */
  thinking?: string | null;
  /** PI's token cap in force; null means the model's full window. */
  contextLimit?: number | null;
  /** Copilot's context tier in force, when the backend has tiers instead of a token cap. */
  contextTier?: ContextTier | null;
  mode?: SessionMode | null;
  presetId?: string | null;
  presetName?: string | null;
  /** The skills the prompt carried; empty means the agent picked its own. */
  skills?: string[];
  approvals?: ApprovalMode | null;
}

/**
 * What one request cost, as the backend reported it for that call. A figure the backend did not report is absent,
 * never a guess: PI reports dollars and tokens, the Copilot CLI reports AI credits and no per-call tokens.
 */
export interface RequestUsage {
  /** Dollars, on OpenRouter/PI. */
  costUsd?: number;
  /** GitHub Copilot AI credits spent on this call, from the CLI's own usage log. */
  credits?: number;
  tokensIn?: number;
  tokensOut?: number;
  /**
   * What the backend really served the request with, from the Copilot CLI's usage log. `auto` picks the model, the
   * effort and the context itself, so these can differ from `settings`; a reply spanning several calls can list more.
   */
  served?: { models: string[]; efforts: string[]; contextWindow?: number };
}

/** One participant (a child session) of a native orchestration run (`run_approach`). */
export interface ApproachParticipant {
  /** Stable id within the run: `builder`, `verifier`, `proposer-1`, `voter-1`, `reviewer-security`, `attempt-1`, `lane-api`… */
  id: string;
  role: 'builder' | 'verifier' | 'proposer' | 'voter' | 'reviewer' | 'attempt' | 'lane';
  /** Short human label shown on the card (Builder, Verifier, Security reviewer, Attempt 1, lane name…). */
  label: string;
  /** What this participant is for: the aspect, the proposal label, the model family, a lane's area… */
  detail?: string;
  childId?: string;
  preset?: string;
  model?: string | null;
  state: 'running' | 'done' | 'failed' | 'stopped' | 'interrupted';
  costUsd?: number;
  tokensIn?: number;
  tokensOut?: number;
  /** Short result line: the verdict, the vote, the findings count, an error, a lane summary… */
  summary?: string;
  /** best-of-n / parallel-lanes: the isolated worktree and branch this participant ran in. */
  worktree?: string;
  branch?: string;
  /** best-of-n: the eval command result for this attempt. */
  eval?: ApproachEvalResult;
  /** best-of-n / parallel-lanes: this attempt or lane's diff against the run's base commit. */
  diff?: ApproachDiffStat;
  /** best-of-n: this attempt uniquely passed its eval and its changes were applied. */
  winner?: boolean;
}

/** One file in an approach attempt or lane's diff against the base commit. */
export interface ApproachDiffFile {
  path: string;
  added: number;
  removed: number;
}

/** An approach attempt or lane's diff stat against the base commit (including untracked files). */
export interface ApproachDiffStat {
  added: number;
  removed: number;
  files: ApproachDiffFile[];
}

/** The result of running a best-of-n attempt's eval command in its worktree. */
export interface ApproachEvalResult {
  command: string;
  status: 'passed' | 'failed' | 'timeout' | 'error' | 'stopped';
  exitCode?: number;
  timedOut?: boolean;
  durationMs: number;
  /** Bounded excerpt of the command's combined output. */
  output?: string;
}

/** Why a worktree-backed run did not auto-apply its changes: the guard kept every attempt/lane for a person to resolve. */
export type ApproachGuardCode = 'tie' | 'none-passed' | 'participant-failed' | 'eval-unreliable' | 'base-changed' | 'conflict' | 'apply-failed' | 'stopped';

/** What happened to the changes of a best-of-n or parallel-lanes run. */
export interface ApproachApplyOutcome {
  status: 'applied' | 'guarded';
  /** The guard that blocked auto-apply, when status is `guarded`. */
  code?: ApproachGuardCode;
  /** One sentence on what was applied or why it was guarded, for the card and the tool result. */
  reason?: string;
  /** The session repo HEAD the run started from. */
  baseCommit?: string;
  /** Files changed in the base working tree when applied. */
  files?: string[];
}

export type ApproachVerdict = 'APPROVE' | 'APPROVE_WITH_CHANGES' | 'REVISE' | 'UNKNOWN';

export interface ApproachFinding {
  severity: 'high' | 'medium' | 'low' | 'unknown';
  aspect: string;
  location: string;
  problem: string;
  fix: string;
}

export interface ApproachProposal {
  /** Anonymised label the voters saw: A, B, C… */
  label: string;
  /** The real model that wrote it (shown to the user, hidden from the voters). */
  model: string;
  summary: string;
  text: string;
}

export interface ApproachVote {
  voterLabel: string;
  voterModel: string;
  ok: boolean;
  winner?: string;
  ranking?: string[];
  reason?: string;
  raw?: string;
}

/** What a native orchestration run produced: only the fields of its pattern are set. */
export interface ApproachRunResult {
  pattern: ApproachPatternId;
  verdict?: ApproachVerdict;
  builderSummary?: string;
  verifierReport?: string;
  files?: string[];
  proposals?: ApproachProposal[];
  votes?: ApproachVote[];
  tally?: Array<{ label: string; votes: number }>;
  recommendation?: string;
  findings?: ApproachFinding[];
  reviewers?: Array<{ aspect: string; ok: boolean; count: number }>;
  /** best-of-n / parallel-lanes: what was applied to the base working tree, or the guard that kept the worktrees. */
  apply?: ApproachApplyOutcome;
}

/** One check of a `check-run` item. */
export interface CheckRunEntry {
  id: string;
  name: string;
  icon: string;
  state: 'queued' | 'running' | 'done' | 'failed' | 'stopped';
  /** Its sub-agent session, once started. */
  childId?: string;
  status?: import('./checks.js').CheckStatus;
  counts?: import('./checks.js').CheckCounts;
  /** Its one-line summary, once it answered. */
  summary?: string;
  costUsd?: number;
}

export type CheckRunTimelineItem = Extract<TimelineItem, { kind: 'check-run' }>;

export type TimelineItem =
  | { kind: 'user'; id: string; at: string; text: string; attachments?: AttachmentRef[]; quotes?: SentQuote[]; from?: MessageOrigin; sender?: MessageSender; /** The page's id for this prompt, echoed so its optimistic row is replaced rather than copied. */ clientId?: string; /** It joined a running turn: the agent's first reply after it answers it, even when more work follows. */ midTask?: boolean; }
  | {
      kind: 'assistant';
      /** Engine facts from this turn's openspec_status reads, preserved with the reply. */
      statusSnapshots?: ChangeReport[];
      id: string;
      at: string;
      text: string;
      model?: string;
      /** What that one request ran with. Absent on items written before the engine recorded it. */
      settings?: RequestSettings;
      /** What that one request cost. Absent on items written before the engine recorded it. */
      usage?: RequestUsage;
      /** Milliseconds the backend took to generate this reply, when it measured them. Absent on older items. */
      durationMs?: number;
      /** Milliseconds the whole turn took, from the prompt starting to be processed to this turn's final reply. On the turn's final assistant item only. */
      turnMs?: number;
      /** The user marked this answer as good (1) or bad (-1). */
      rating?: 1 | -1;
      /** An agentic hook rewrote this answer: 	ext is what the user sees, this is what the agent wrote. */
      original?: string;
      /** The hooks that rewrote it, by name. */
      rewrittenBy?: string[];
    }
  | { kind: 'thinking'; id: string; at: string; text: string; }
  | { kind: 'tool'; id: string; at: string; callId: string; name: string; title: string; args?: unknown; resultText?: string; ok?: boolean; durationMs?: number; images?: ToolImage[]; }
  | { kind: 'question'; id: string; at: string; question: Question; }
  | { kind: 'secret'; id: string; at: string; request: SecretRequest; }
  | { kind: 'approval'; id: string; at: string; approval: Approval; }
  | { kind: 'subagent'; id: string; at: string; childId: string; name: string; task: string; state: 'running' | 'done' | 'error' | 'interrupted'; outcome?: SubagentOutcome | null; reason?: string; text?: string; }
  /**
   * A native orchestration run (`run_approach`): the pattern, its participants, live state, total spend, result and (while
   * running) the Stop control. Persisted like any other timeline item; updates in place via `timeline.item` events.
   */
  | {
      kind: 'approach-run';
      id: string;
      at: string;
      runId: string;
      pattern: ApproachPatternId;
      /** The agent's one-line reason for this run, when it gave one. */
      reason?: string;
      state: 'running' | 'done' | 'failed' | 'stopped' | 'interrupted' | 'attention';
      participants: ApproachParticipant[];
      /** best-of-n / parallel-lanes: the session repo HEAD the run started from. */
      baseCommit?: string;
      startedAt: string;
      endedAt?: string;
      costUsd?: number;
      tokensIn?: number;
      tokensOut?: number;
      result?: ApproachRunResult;
      error?: string;
    }
  /**
   * A parallel checks run (`run_checks`, ADR-0090): each picked check as a read-only sub-agent, live, then one combined
   * report. Persisted like any other timeline item; updates in place via `timeline.item` events.
   */
  | {
      kind: 'check-run';
      id: string;
      at: string;
      runId: string;
      /** What was checked: a change name, a branch, "uncommitted changes". */
      label: string;
      state: 'running' | 'done' | 'failed' | 'stopped' | 'interrupted';
      checks: CheckRunEntry[];
      startedAt: string;
      endedAt?: string;
      costUsd?: number;
      /** Where the combined report went: a Workspace artifact, or a file (an OpenSpec change's review folder). */
      report?: { artifactId?: string; path?: string; name?: string; title?: string };
      /** Kept in the run record when saving the report elsewhere failed. */
      reportText?: string;
      error?: string;
    }
  | { kind: 'next'; id: string; at: string; steps: NextStepItem[]; }
  | { kind: 'links'; id: string; at: string; sessionIds: string[]; note?: string; }
  | { kind: 'cancelled'; id: string; at: string; text: string; runId?: string; attachments?: AttachmentRef[]; quotes?: SentQuote[]; }
  | { kind: 'error'; id: string; at: string; text: string; }
  /** One quiet line about the session itself, not about its work: the app moved it to another backend here. */
  | { kind: 'note'; id: string; at: string; text: string; }
  /**
   * `rollover`: not a summary but a fresh model context (Smart compact, ADR-0096); the chat above it stays whole. It
   * says whether the cache was cold or warm, and the size of the context before and after.
   */
  | { kind: 'compaction'; id: string; at: string; summary?: string; rollover?: boolean; reason?: 'cold' | 'warm'; tokensBefore?: number; tokensAfter?: number; }
  /** Agentic hooks that ran at one trigger: one compact row naming each, which opens the run. */
  | {
    kind: 'hook'; id: string; at: string; trigger: import('./hooks.js').HookTriggerId; runs: import('./hooks.js').HookRunSummary[];
    /** When the first hook on the trigger started, and when the last one ended (unset while any still runs). */
    startedAt?: string; endedAt?: string;
    /** The session was held until the waited-for hooks answered. */
    waited?: boolean;
  }
  /**
   * A setting change the thread keeps. Only a deliberate Apply now that stopped a running turn to put the picks in
   * force is recorded here (`reason: 'apply-now'`); a pick made while a turn runs or while the session is idle lives
   * in the session's pending settings and summary, not in the transcript. */
  | { kind: 'config'; id: string; at: string; changes: ConfigChange[]; reason?: 'apply-now'; };

export interface SessionMetrics {
  contextTokens: number;
  contextWindow: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  compactions: number;
  costUsd: number;
  /** GitHub Copilot AI credits spent so far, when the backend reports them. */
  credits?: number | null;
  model?: string | null;
  thinking?: string | null;
}

export interface ChatPayload {
  items: TimelineItem[];
  metrics: SessionMetrics;
  questions: Question[];
  /** Secret requests of the session (the names and what they are for; never a value). */
  secrets: SecretRequest[];
  approvals: Approval[];
  subagents: SubagentInfo[];
  /** Commands the agent runs or ran in the background, oldest first. */
  background?: BackgroundCommand[];
  /** Messages waiting for the current turn to end, in order. */
  queue: QueuedMessage[];
  /** What PI has been told mid-turn (steering), for the "in this turn" line. */
  steering: string[];
  /** The visible goal and todo list of this session. */
  plan: SessionPlan;
  /** Last user prompt, so the UI can offer "retry" after a failure. */
  lastPrompt?: string | null;
  /** What this session's backend can actually do. */
  capabilities?: BackendCapabilities;
}

/**
 * How a sub-agent says its task went, with `report_outcome`: it did what was asked (`complete`), did some of it
 * (`partial`) or could not do the main part (`blocked`). The engine cannot tell this from a finished turn: a worker that
 * lacked the tools for the job still ends its turn normally.
 */
export type SubagentOutcome = 'complete' | 'partial' | 'blocked';

export interface SubagentInfo {
  childId: string;
  parentId: string;
  name: string;
  task: string;
  presetId?: string | null;
  /** `interrupted`: the app stopped while it ran, so it never finished (see `sessions.ts` at boot). */
  state: 'running' | 'done' | 'error' | 'interrupted';
  /** What it reported with `report_outcome`; absent when it ended without reporting. */
  outcome?: SubagentOutcome | null;
  reason?: string;
  startedAt: string;
  endedAt?: string | null;
  tokens: number;
  toolCalls: number;
  text?: string;
}

/**
 * A command an agent runs in the background with `start_command` while it goes on working (ADR-0054): a dev server, a
 * test run, a build. Its output is read on its own (`GET /api/sessions/:id/background/:commandId`).
 */
export interface BackgroundCommand {
  id: string;
  /** What the agent calls it: "Dev server". */
  name: string;
  command: string;
  /** `interrupted`: it ended because howlness closed or its conversation went away. */
  state: 'running' | 'done' | 'failed' | 'stopped' | 'interrupted';
  startedAt: string;
  endedAt?: string | null;
  /** Null when it was stopped or never ran. */
  exitCode?: number | null;
  stoppedBy?: 'agent' | 'user' | 'app';
  /** The last line it printed. */
  lastLine: string;
  /** How much it has printed so far; changes whenever there is more to read. */
  outputChars: number;
}

/**
 * A message the user sent while the agent was working. It waits in order until
 * the current turn ends, unless the user sends it now or removes/edits it.
 */
export interface QueuedMessage {
  id: string;
  text: string;
  createdAt: string;
  attachments?: AttachmentRef[];
  quotes?: SentQuote[];
  /** The page's id for this prompt, echoed so its optimistic queue row is replaced rather than copied. */
  clientId?: string;
  /** Set when the message was not typed in the composer (Workspace Master, review…). */
  from?: MessageOrigin | null;
  /** The session that sent it, when another session did. */
  sender?: MessageSender | null;
  /** It joins the running turn at the agent's next step; it stays listed until the agent has read it. */
  steering?: boolean;
}

export type GoalStatus = 'active' | 'done' | 'blocked';
export type TodoStatus = 'pending' | 'in_progress' | 'completed';

/** The end state the session is working towards; the agent may redefine it. */
export interface SessionGoal {
  objective: string;
  /** What counts as done, when the agent wrote it down. */
  doneWhen?: string | null;
  status: GoalStatus;
  /** Why it is blocked, or any short remark from the agent. */
  note?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TodoItem {
  id: string;
  content: string;
  status: TodoStatus;
}

/** What the session is doing and how: one goal plus the ordered steps. */
export interface SessionPlan {
  goal: SessionGoal | null;
  todos: TodoItem[];
  /** The agent's working notes (decisions, findings, dead ends): what a fresh model context starts from. */
  notes?: string;
}

/**
 * How the Artifacts tab shows an artifact: rendered markdown, monospace text, a sandboxed HTML page, an image, or
 * (anything else) a file to download.
 */
export type ArtifactKind = 'markdown' | 'text' | 'html' | 'image' | 'file';

/** Who last wrote an artifact: the user from the Artifacts tab, or an agent session. */
export interface ArtifactEditor {
  by: 'user' | 'ai';
  /** The session that wrote it (AI), or the one the user had open; null when unknown. */
  sessionId?: string | null;
  sessionTitle?: string | null;
  at: string;
}

/**
 * Something a session decided to keep in front of the user: a design, a mockup, a report, a plan. Kept by howlness in
 * its data folder, never in the repo, in one collection per repo or folder that every session of it shares.
 */
export interface RepoArtifact {
  id: string;
  scopeId: string;
  title: string;
  /** One line on what it is, shown under the title in the list. */
  summary?: string | null;
  kind: ArtifactKind;
  /** The stored file's name (no folders). */
  filename: string;
  mime: string;
  size: number;
  createdAt: string;
  updatedAt: string;
  /** The session that published it first. */
  sessionId: string | null;
  sessionTitle?: string | null;
  /** That session no longer exists. */
  orphan?: boolean;
  lastEditor: ArtifactEditor;
  /** Hash of the stored bytes: a write quoting another one is refused (409). */
  etag: string;
}

/** An artifact that was deleted, so an old link can say so instead of "not found". */
export interface DeletedArtifact {
  id: string;
  title: string;
  deletedAt: string;
}

export interface RepoArtifactList {
  artifacts: RepoArtifact[];
  deleted: DeletedArtifact[];
}

/** An artifact with its text (for text kinds), as the reader shows it. */
export interface ArtifactContent {
  artifact: RepoArtifact;
  content: string;
  /** The text was cut at the read limit. */
  truncated: boolean;
  /** Not text: shown by `previewUrl` (image, HTML) or downloaded. */
  binary: boolean;
  /** The stored file is gone. */
  missing?: boolean;
  /** Hash of the file as read; an edit quotes it when saving. */
  etag?: string;
  /**
   * A read-only URL of the bytes, signed for this artifact and version and needing no app token, for an `<img>` or a
   * sandboxed `<iframe>`. Relative to the engine's origin.
   */
  previewUrl?: string;
}

export interface Statement {
  /** Engine info for the UI boot handshake (also used when running in a browser). */
  port: number;
  token: string;
  dataDir: string;
  version: string;
  node: string;
  openrouter: boolean;
  bootId?: string;
}

export type EngineEvent =
  | { type: 'hello'; sessionId: ''; seq: number; at: string; statement: Statement; }
  | { type: 'session.state'; sessionId: string; seq: number; at: string; state: SessionState; }
  | { type: 'session.updated'; sessionId: string; seq: number; at: string; session: SessionSummary; }
  | { type: 'run.start'; sessionId: string; seq: number; at: string; runId: string; model?: string | null; thinking?: string | null; }
  | {
      type: 'run.end'; sessionId: string; seq: number; at: string; runId: string;
      reason: 'done' | 'aborted' | 'error'; error?: string;
      /** Ends the run lifecycle without announcing completion or consuming a pending result subscription. */
      quiet?: true;
    }
  | { type: 'text.delta'; sessionId: string; seq: number; at: string; runId: string; text: string; }
  | { type: 'thinking.delta'; sessionId: string; seq: number; at: string; runId: string; text: string; }
  | { type: 'message.end'; statusSnapshots?: ChangeReport[]; sessionId: string; seq: number; at: string; runId: string; text: string; itemId?: string; settings?: RequestSettings; usage?: RequestUsage; durationMs?: number; }
  | { type: 'tool.start'; sessionId: string; seq: number; at: string; runId: string; callId: string; name: string; title: string; args?: unknown; }
  | { type: 'tool.update'; sessionId: string; seq: number; at: string; runId: string; callId: string; text: string; }
  | { type: 'tool.end'; sessionId: string; seq: number; at: string; runId: string; callId: string; ok: boolean; resultText?: string; durationMs?: number; images?: ToolImage[]; }
  | { type: 'usage'; sessionId: string; seq: number; at: string; runId: string; input: number; output: number; cacheRead: number; cacheWrite: number; costUsd: number; credits?: number | null; }
  | { type: 'today-spend'; sessionId: ''; seq: number; at: string; spend: ReviewCost; byBackend?: SpendByBackend; }
  /** What the model currently holds in its context window; `size` is null while the window is unknown. */
  | { type: 'context'; sessionId: string; seq: number; at: string; used: number; size: number | null; }
  | { type: 'compaction'; sessionId: string; seq: number; at: string; phase: 'start' | 'end'; reason?: string; }
  | { type: 'question.asked'; sessionId: string; seq: number; at: string; question: Question; }
  /** The user's answers so far in a batch they have not submitted yet (one event per wizard step). */
  | { type: 'question.drafted'; sessionId: string; seq: number; at: string; questions: Question[]; }
  | { type: 'question.answered'; sessionId: string; seq: number; at: string; questionId: string; answer: string; attachments?: AttachmentRef[]; answeredBy?: MessageSender | null; }
  /** The user stopped the turn before answering: the question is settled and waits for nothing. */
  | { type: 'question.dismissed'; sessionId: string; seq: number; at: string; questionId: string; }
  /** A session asked for workspace secrets: the card shows the names and what they are for, never a value. */
  | { type: 'secret.asked'; sessionId: string; seq: number; at: string; request: SecretRequest; }
  /** The user saved (or kept) the secrets: only the names travel back. */
  | { type: 'secret.answered'; sessionId: string; seq: number; at: string; requestId: string; saved: string[]; skipped: string[]; }
  /** The user stopped the turn before answering: the request waits for nothing. */
  | { type: 'secret.dismissed'; sessionId: string; seq: number; at: string; requestId: string; }
  | { type: 'approval.asked'; sessionId: string; seq: number; at: string; approval: Approval; }
  | { type: 'approval.resolved'; sessionId: string; seq: number; at: string; approvalId: string; decision: ApprovalDecision; }
  | { type: 'background'; sessionId: string; seq: number; at: string; command: BackgroundCommand; }
  | { type: 'subagent.start'; sessionId: string; seq: number; at: string; childId: string; name: string; task: string; }
  | { type: 'subagent.end'; sessionId: string; seq: number; at: string; childId: string; ok: boolean; outcome?: SubagentOutcome | null; reason?: string; text?: string; }
  | { type: 'notice'; sessionId: string; seq: number; at: string; level: 'info' | 'warn' | 'error'; text: string; }
  /** The prompt's files travel with the row, so a window that did not send it still draws its `#n` chips. */
  | { type: 'message.user'; sessionId: string; seq: number; at: string; text: string; from?: string | null; sender?: MessageSender | null; quotes?: SentQuote[]; clientId?: string | null; attachments?: AttachmentRef[]; midTask?: boolean; }
  | { type: 'message.cancelled'; sessionId: string; seq: number; at: string; runId: string; text: string; }
  /**
   * The buttons under the reply. `itemId` is the timeline item's id, so a call later in the same turn replaces that
   * item in place; absent from older engines, which always appended and whose ids the UI derives from `seq`.
   */
  | { type: 'next_steps'; sessionId: string; seq: number; at: string; steps: NextStepItem[]; itemId?: string; }
  | { type: 'links'; sessionId: string; seq: number; at: string; sessionIds: string[]; note?: string; }
  | { type: 'config'; sessionId: string; seq: number; at: string; changes: ConfigChange[]; reason?: 'apply-now'; }
  /** The thread was cut back to before one of its prompts: a window showing it reloads the thread. */
  | { type: 'rewound'; sessionId: string; seq: number; at: string; itemId: string; }
  | { type: 'queue'; sessionId: string; seq: number; at: string; steering: string[]; items: QueuedMessage[]; }
  | { type: 'plan'; sessionId: string; seq: number; at: string; plan: SessionPlan; }
  | { type: 'artifacts'; sessionId: ''; seq: number; at: string; scopeId: string; artifacts: RepoArtifact[]; deleted: DeletedArtifact[]; }
  | { type: 'openspec.changed'; sessionId: ''; seq: number; at: string; scopeId: string; change?: string | null; openspec: OpenSpecInfo | null; }
  | { type: 'memory.changed'; sessionId: ''; seq: number; at: string; scopeId: string; }
  /** The user memory (notes or glossary) changed: Settings > You reloads it. */
  | { type: 'user_memory.changed'; sessionId: ''; seq: number; at: string; }
  /** The Sessions Tracker grouping changed (a refresh finished, or the tracker was switched). */
  | { type: 'session-tracker.changed'; sessionId: ''; seq: number; at: string; tracker: SessionTrackerState; }
  /** One workspace switched a capability: a window showing its Capabilities tab reloads it. */
  | { type: 'capabilities.changed'; sessionId: ''; seq: number; at: string; scopeId: string; }
  | { type: 'scope.clone'; sessionId: ''; seq: number; at: string; scopeId: string; clone: ScopeClone; }
  /** A timeline item changed in place or arrived outside a turn's events (a hook row, an approach run starting/updating): the chat swaps it by id. */
  | { type: 'timeline.item'; sessionId: string; seq: number; at: string; item: TimelineItem; }
  /** An agentic hook asked to tell the user something: a desktop notification and a toast. */
  | { type: 'hook.notify'; sessionId: string; seq: number; at: string; hook: string; text: string; }
  /** The hook files changed (saved, toggled, deleted, edited on disk): Configure reloads its list. */
  | { type: 'hooks.changed'; sessionId: ''; seq: number; at: string; }
  /** The Copilot account's monthly quota was read again (null: it can no longer be read). */
  | { type: 'copilot.quota'; sessionId: ''; seq: number; at: string; quota: CopilotQuota | null; };

export interface RunState {
  scopeId: string;
  state: 'stopped' | 'starting' | 'running' | 'exited';
  url?: string | null;
  /** The legacy run.json pids; empty for an environment, which is probed by port and health instead. */
  pids: number[];
  ports: number[];
  sessionId?: string | null;
  /** The workspace environment has an env.json (its runbook and logs live next to it). */
  hasProfile?: boolean;
  error?: string | null;
}

export interface AppState {
  version: string;
  /**
   * True when the engine runs from a source checkout: `version` is then the checkout's placeholder (0.1.0), and the
   * page shows the latest published release's version instead. Absent on a published payload (= false).
   */
  devBuild?: boolean;
  node: string;
  dataDir: string;
  /** `copilot`: the Copilot-only install, which has no OpenRouter (PI) backend at all. Absent on older engines (= `full`). */
  edition?: 'full' | 'copilot';
  /** False where the Terminal tab is not offered (Linux: no node-pty prebuild ships there). Absent on older engines (= offered). */
  terminal?: boolean;
  openrouter: boolean;
  /** Non-secret fingerprint of the OpenRouter key in use (prefix and last 4), never the key itself. */
  openrouterKeyHint?: string | null;
  /**
   * Why the key this engine can see cannot be used (a token from another service, or text that is not a key): one
   * sentence naming the place to fix it. Null or absent when the key is usable or there is none. Such a key is never
   * handed to OpenRouter, so this is where the user has to hear about it, not from a failed turn.
   */
  openrouterKeyProblem?: OpenRouterKeyProblem | null;
  /** True when the engine has a usable DeepSeek key (it runs the DeepSeek provider through the same PI loop). */
  deepseek?: boolean;
  /** Non-secret fingerprint of the DeepSeek key in use (prefix and last 4), never the key itself. */
  deepseekKeyHint?: string | null;
  /** Why the DeepSeek key this engine can see cannot be used; null or absent when it is usable or there is none. */
  deepseekKeyProblem?: DeepSeekKeyProblem | null;
  /** True when the engine runs with the built-in mock provider (no real key needed). */
  mock?: boolean;
  /** The backend new sessions use. */
  backend?: BackendId;
  /** The Copilot CLI, when it is the selected backend (or has been checked). */
  copilot?: CopilotStatus | null;
  /** The Copilot account's monthly quota as last read (null: not read yet, or unreadable). Refreshed in the background. */
  copilotQuota?: CopilotQuota | null;
  /** All-session spend recorded for the current local day; Copilot credits stay unconverted on the wire. */
  todaySpend?: ReviewCost;
  /** The same day's spend per backend; absent on an engine that predates per-backend totals. */
  todaySpendByBackend?: SpendByBackend;
  /** The Sessions Tracker's map of the active sessions (ADR-0111); absent on an engine that has none. */
  sessionTracker?: SessionTrackerState;
  /** New per engine process: the UI resets its event cursor when it changes. */
  bootId: string;
  scopes: Scope[];
  sessions: SessionSummary[];
  /** The side chats (ADR-0058), kept out of `sessions` so no list or count shows them. */
  sideChats?: SessionSummary[];
  runs: RunState[];
  /** Models of the selected backend. */
  models: ModelInfo[];
  presets: Preset[];
  /**
   * How many capabilities each workspace keeps for itself, against Configure: its Capabilities tab badge. Absent on
   * an engine that predates per-workspace capabilities.
   */
  capabilityOverrides?: Record<string, number>;
  settings: Settings;
}

/** One backend's picks for new sessions in Settings. A missing field is no saved choice. */
export interface BackendDefaults {
  /** "Start on": a model reference of this backend, or null for the model last used on it. */
  model?: string | null;
  /** Effort for the first session of this backend, before anything is remembered. */
  thinking?: string | null;
  /** The context size new sessions of this backend start on. */
  context?: ContextSetting;
}

/** One backend's runbook generator picks (the new per-backend shape; the old flat `runbookGenerator` is still read). */
export interface BackendRunbookGenerator {
  model?: string | null;
  thinking?: string | null;
  context?: ContextSetting;
}

/** What the user last ran a session with on one backend: new sessions and dialogs start on it. */
export interface LastUsedChoice {
  /** `provider/id`, as in the model picker. */
  model: string | null;
  thinking: string | null;
  /** PI only: the token cap the user last chose, or null for the model's maximum. */
  contextLimit?: number | null;
  /** Copilot only: the context tier the user last chose. */
  contextTier?: ContextTier | null;
}

export interface Settings {
  /** Legacy global "always start on" (before per-backend defaults); read through `backendDefaults`. */
  defaultModel: string | null;
  /** Legacy global effort (before per-backend defaults); read through `backendDefaults`. */
  defaultThinking: string;
  /** Legacy global context choice (before per-backend defaults); read through `backendDefaults`. */
  defaultContext?: ContextSetting;
  /** The model, effort and context new sessions start on, per backend. */
  defaults?: Partial<Record<BackendId, BackendDefaults>>;
  /** The model and effort last used, per backend. Written by the engine, never by the Settings page. */
  lastUsed?: Partial<Record<BackendId, LastUsedChoice>>;
  /**
   * The models each backend may use, by reference (`provider/id`, e.g. `openrouter/deepseek/deepseek-v4.1-flash-1017`
   * or `deepseek/deepseek-flash`; a Copilot model is `copilot/<id>`). **Absent or empty means every model of that
   * backend is allowed** (nobody can lock themselves out); a non-empty list is the whole catalogue its pickers offer,
   * and no session starts or switches to a model outside it. A session already running on a model its backend stops
   * allowing keeps running.
   */
  allowedModels?: Partial<Record<BackendId, string[]>>;
  /** UI preference: navigation rail collapsed. */
  hosts: string[];
  approvalPolicy: ApprovalPolicy;
  theme: 'dark' | 'light';
  searchRoots: string[];
  /** Which agent backend new sessions use. OpenRouter (PI) is the default. */
  backend: BackendId;
  /** GitHub Copilot CLI options. */
  copilot?: CopilotSettings;
  /** OpenSpec feature options, shared by every OpenSpec workspace. */
  openspec?: OpenSpecSettings;
  /** Web address of the Jira site (`https://jira.example.com`): lets a bare key in a message link to `/browse/KEY`. */
  jiraBaseUrl?: string | null;
  /** The VS Code to open folders and files with; empty or null finds it (`code` on PATH, or the Mac app). */
  vscodePath?: string | null;
  /** How the engine copes with failures; every field falls back to its default when missing. */
  resilience?: ResilienceSettings;
  /** What sessions may do with each CLI tool (kubectl, aws, gh, git), by tool id; see `cli-tools.ts` in the engine. */
  cliTools?: Record<string, import('./cli-tools.js').CliToolSetting>;
  /** The user memory's limits and write switch (Settings > You); every field falls back to its default when missing. */
  userMemory?: UserMemorySettings;
  /**
   * Legacy global runbook generator picks (before they were per backend); read through `backendRunbookGenerator`.
   * The model, effort and context size of the sessions that write a runbook and env.json: a workspace's Run, and an
   * OpenSpec change's Local env, K8s env and "Regenerate with AI". A missing field falls back to the stage's own choice.
   */
  runbookGenerator?: { model?: string | null; thinking?: string | null } & ContextSetting;
  /** The runbook generator picks per backend. */
  runbookGenerators?: Partial<Record<BackendId, BackendRunbookGenerator>>;
  /** The auto-approval classifier's model and effort per backend (ADR-0057); a session uses its own backend's. */
  autoApprovers?: Partial<Record<BackendId, BackendAutoApprover>>;
  /** The Sessions Tracker's model, effort and on/off switch per backend (ADR-0111); the tracker calls the active backend. */
  sessionTracker?: Partial<Record<BackendId, BackendSessionTracker>>;
  /** What the auto-approval classifier decided so far. Written by the engine, never by the Settings page. */
  autoApproveStats?: AutoApproveStats;
  /** The quiet cost hint above the message box (docs/COST-METRICS.md). On unless false. */
  costHints?: boolean;
}

/** One backend's auto-approval classifier: `auto` (or nothing) is the backend's fastest good model. */
export interface BackendAutoApprover {
  model?: string | null;
  thinking?: string | null;
}

/** One backend's Sessions Tracker picks: `auto` (or nothing) is the backend's fastest good model. */
export interface BackendSessionTracker {
  model?: string | null;
  thinking?: string | null;
  /** Off: no model calls are made and Ctrl P shows the flat session list. On unless false. */
  enabled?: boolean;
}

/** A named cluster inside a Sessions Tracker goal. */
export interface SessionTrackerSubgroup {
  label: string;
  sessionIds: string[];
}

/** One goal of the Sessions Tracker: a short label and the sessions working on it. */
export interface SessionTrackerGoal {
  id: string;
  label: string;
  subgroups?: SessionTrackerSubgroup[];
  sessionIds: string[];
}

/** The Sessions Tracker's current map of the active sessions, as every window shows it. */
export interface SessionTrackerState {
  version: 1;
  /** When the shown grouping was built; null before the first answer. */
  updatedAt: string | null;
  /** The backend that grouped it; null for the structural fallback. */
  backend: BackendId | null;
  /** The model reference that produced the grouping; null for the structural fallback. */
  model: string | null;
  /** True while the goals are structural fallback groups (no model answer yet). */
  fallback: boolean;
  /** Whether the tracker is switched on for the active backend. */
  enabled: boolean;
  /** A tracked session changed since the grouping, or the grouping is older than the stale time. */
  stale: boolean;
  /** A model refresh is in flight. */
  refreshing?: boolean;
  goals: SessionTrackerGoal[];
}

export interface AutoApproveStats {
  /** Calls the classifier let run. */
  allowed: number;
  /** Calls it refused, with a reason the agent got back. */
  blocked: number;
  /** Calls that showed the approval card because the classifier failed or blocked too often. */
  fellBack: number;
}

export interface ResilienceSettings {
  /** Extra attempts after a transient provider error (network, 5xx, 429) before a session fails. 0 turns it off. Default 3. */
  transientRetries?: number;
  /** Seconds a shell command may run when the call gives no timeout. 0 means no default. Default 600. */
  commandTimeoutSeconds?: number;
  /** The longest timeout a shell command may ask for, in seconds. Default 3600. */
  commandMaxTimeoutSeconds?: number;
  /** How often a Workspace Master or Change Master may recover one session before it has to ask the user. Default 3. */
  leadRecoveries?: number;
}

/** What a failed or recovering session looks like to its reader: the engine is retrying, or a lead was told or is recovering it. */
export interface SessionRecovery {
  phase: 'retrying' | 'notified' | 'recovering';
  /** The lead that was told, or that is recovering it. */
  lead?: string;
  /** Engine retry progress (phase `retrying`). */
  attempt?: number;
  max?: number;
  /** Recoveries a lead already made, of `cap`. */
  recoveries?: number;
  cap?: number;
}

/**
 * `auto` (the default, ADR-0057): what `safe` would ask about goes to a model classifier instead of a card; the card
 * only appears when the classifier fails, or after it blocked too often.
 */
export type ApprovalMode = 'ask' | 'safe' | 'auto' | 'all';

export interface ApprovalPolicy {
  mode: ApprovalMode;
  /** The user picked the mode in Settings; an install that never did moves to a new default (`safe` → `auto`). */
  modeChosen?: boolean;
  /** Shell commands matching these patterns are always denied. */
  denyPatterns: string[];
  /** Tool names always allowed. */
  alwaysAllow: string[];
}

/** One uncommitted file of a checkout (the Source control tab): its state and how many lines changed. */
export interface UncommittedFile {
  path: string;
  status: 'M' | 'A' | 'D';
  /** Not tracked by git yet. */
  untracked: boolean;
  staged: boolean;
  /** Lines added and removed against HEAD; null for a binary file. */
  added: number | null;
  removed: number | null;
}

export interface GitFileChange {
  path: string;
  status: string;
  staged: boolean;
}

export interface DiffFile {
  path: string;
  added: number;
  removed: number;
  patch: string;
  /** Where the file sits in the suggested reading order of the pull request; absent when none was worked out. */
  order?: FileOrder;
}

/**
 * A suggested place to read a changed file, worked out from what the changed code files import (ADR-0059). Layer 0 is
 * specs and docs, then the code from the files that use the others down to what they use; null when it could not be placed.
 */
export interface FileOrder {
  layer: number | null;
  /** Position in the whole reading order, from 0: a file's companions (template, style, test) follow it. */
  rank: number;
  /** Why it sits there, in one sentence. */
  why: string;
  /** Other changed files this one uses, and the ones that use it. */
  uses: string[];
  usedBy: string[];
}

export interface Review {
  id: string;
  scopeId: string;
  number: number;
  title: string;
  url: string;
  host: string;
  repo: string;
  headSha?: string | null;
  /** The pull request's head branch: a Jira key usually sits in it when the title has none. */
  headRef?: string | null;
  /** Jira keys recorded when a Jira search found this pull request (its title and head branch supply the rest). */
  jiraKeys?: string[];
  createdAt: string;
  runs: ReviewRun[];
  /** Comments sent to GitHub from this app, newest last. */
  posted?: PostedReviewComment[];
  /** Every review submitted from this app, newest first. */
  submissions?: ReviewSubmissionRecord[];
  /** Addressed checks: a read-only session that judges whether posted comments were addressed. Newest first. */
  checks?: AddressedCheck[];
  /** Manual (or checked) status of GitHub review threads not posted from this app, by root comment id. */
  threadStatus?: Record<string, AddressedVerdict>;
  /** A pending GitHub review created by this app, never a submitted review. */
  pendingReview?: { id: number; nodeId: string; url: string; body: string; summary?: string } | null;
  /** Findings the user decided not to raise, by `<runId>:<findingId>`. The next full review is told not to repeat them. */
  dismissed?: Record<string, { at: string }>;
  /** Files the user marked as viewed, with the mark of the patch they saw: a push that changes the patch clears it. */
  viewed?: Record<string, string>;
  /** The session started from "Ask about this pull request", when no AI review had run yet. */
  chatSessionId?: string | null;
  /** What this review's sessions cost so far (sub-agents and side chats included, deleted sessions kept); absent until something was spent. */
  cost?: ReviewCost | null;
}

/** Spend: dollars for every backend, plus AI credits for a Copilot session (`credits` is absent when none was used). */
export interface ReviewCost {
  usd: number;
  credits?: number;
}

/** One local day's spend per backend; a backend with no spend today is absent. */
export type SpendByBackend = Partial<Record<BackendId, ReviewCost>>;

/** One Jira issue whose acceptance criteria a review was given. */
export interface ReviewCriteriaIssue {
  key: string;
  title: string;
  url: string;
  /** The acceptance criteria, as plain text. */
  text: string;
  /** The issue description, as plain text. */
  description?: string | null;
}

/** An issue whose acceptance criteria could not be read, and why, in plain words. */
export interface ReviewCriteriaProblem {
  key: string;
  reason: string;
}

/**
 * The acceptance criteria a review (or a group) works from, read from Jira (ADR-0065). `missing`: they could not be read
 * and nothing started; `skipped`: they could not be read and the user chose to go on without them (the verdict says so).
 */
export interface ReviewCriteria {
  status: 'read' | 'missing' | 'skipped';
  issues: ReviewCriteriaIssue[];
  problems: ReviewCriteriaProblem[];
}

/** One file of the pull request at a commit, for the lines the diff leaves out. */
export interface ReviewFile {
  path: string;
  sha: string;
  lines: string[];
}

/** What a Jira key search in the PR Reviews tab added, and what it found already listed. */
export interface ReviewJiraImport {
  /** The key parsed from the pasted Jira link or id. */
  key: string;
  /** The open pull requests of the key that were added to the review list now. */
  added: Review[];
  /** The open pull requests of the key that were already in the list (any new key is recorded on them). */
  alreadyPresent: Review[];
  /** Per-host search failures or pull requests that could not be read; the other results are still included. */
  notes: string[];
}

export interface ReviewPrDetails {
  state: string;
  draft: boolean;
  head: string;
  base: string;
  body: string;
  author: string | null;
  assignees: string[];
  reviewers: { login: string; state: string; url?: string }[];
  checks: { name: string; state: string; url?: string }[];
  comments: { author: string; body: string; url: string; createdAt: string }[];
}

/** `interrupted`: the engine stopped while the run was going; it can be resumed or discarded. */
export type ReviewRunState = 'queued' | 'running' | 'done' | 'error' | 'stopped' | 'interrupted';

export interface ReviewRunSlot {
  /** `review` for a single review, `a`/`b` for the two reviewers of a complex one, `judge` for its judge. */
  slot: 'review' | 'a' | 'b' | 'judge';
  label: string;
  sessionId: string | null;
  state: 'pending' | 'running' | 'done' | 'error' | 'stopped';
}

export interface ReviewRun {
  configuration?: ReviewConfiguration;
  id: string;
  reviewId: string;
  kind: 'single' | 'complex';
  state: ReviewRunState;
  createdAt: string;
  finishedAt?: string | null;
  /** The head commit the run reviewed. */
  headSha?: string | null;
  sessionIds: string[];
  slots?: ReviewRunSlot[];
  judgeSessionId?: string | null;
  findings?: Finding[];
  verdict?: string | null;
  /** What the reviewer says about the whole change, in a sentence or two. */
  summary?: string | null;
  error?: string | null;
  /** A targeted re-review: only these items were looked at again (finding, draft and posted comment ids). */
  focus?: ReviewFocusItem[];
  /** Of a targeted re-review: the items that no longer apply, with why. */
  resolved?: { id: string; reason: string }[];
  /** The acceptance criteria this run was told to check the pull request against (a pull request with a Jira key). */
  criteria?: ReviewCriteria;
}

/** `criteria-missing`: Jira could not be read and the group waits for the user to retry or go on without. */
export type ReviewGroupState = 'criteria-missing' | 'reviewing' | 'synthesizing' | 'done' | 'error' | 'stopped' | 'interrupted';

/** `reused`: a fresh review of the same head was kept; `adopted`: a review the user had started themselves. */
export type ReviewGroupMemberState = 'waiting' | 'reused' | 'running' | 'done' | 'error' | 'stopped';

export interface ReviewGroupMember {
  reviewId: string;
  state: ReviewGroupMemberState;
  /** The run the group uses for this pull request, once there is one. */
  runId?: string | null;
  /** Reused and adopted runs are not the group's to stop. */
  source?: 'new' | 'reused' | 'adopted';
  error?: string | null;
}

export type ReviewCoverageStatus = 'covered' | 'partly' | 'not-covered' | 'cannot-tell';

/** One acceptance criterion and what the pull requests do about it. */
export interface ReviewCoverage {
  id: string;
  issue: string;
  criterion: string;
  status: ReviewCoverageStatus;
  /** The pull requests that cover it, as `repo#number`. */
  prs: string[];
  evidence: string;
}

/** A finding about how the pull requests fit together; it sits on the pull request it matters most for. */
export interface ReviewGroupFinding {
  id: string;
  severity: Finding['severity'];
  title: string;
  problem: string;
  fix?: string;
  /** The primary pull request, when the synthesis named one that is in the group. */
  reviewId: string | null;
  prs: string[];
  file?: string;
  line?: number | null;
}

export interface ReviewGroupSynthesis {
  verdict: string | null;
  summary: string | null;
  coverage: ReviewCoverage[];
  findings: ReviewGroupFinding[];
}

/** "Review all with AI" for the pull requests of one Jira item (ADR-0065). Nothing in it is ever posted. */
export interface ReviewGroup {
  id: string;
  key: string;
  state: ReviewGroupState;
  kind: 'single' | 'complex';
  configuration?: ReviewConfiguration;
  createdAt: string;
  finishedAt?: string | null;
  criteria: ReviewCriteria;
  members: ReviewGroupMember[];
  /** The session that compares the pull requests. */
  sessionId?: string | null;
  synthesis?: ReviewGroupSynthesis | null;
  error?: string | null;
  /** What the comparing session cost (the reviews have their own). */
  cost?: ReviewCost | null;
}

/** The three sessions of a deep review: the two reviewers and the judge that checks and merges what they found. */
export type ReviewRole = 'a' | 'b' | 'judge';

/** What one role runs with. The backend is shared by the whole review, so a role never picks its own. */
export type ReviewRoleConfiguration = Omit<ReviewConfiguration, 'backend' | 'roles'>;

export interface ReviewConfiguration {
  backend?: BackendId;
  presetId?: string;
  model?: string;
  thinking?: string;
  contextTier?: ContextTier;
  /**
   * Deep review only: a role listed here runs with these fields instead of the shared ones above, which stay the
   * fallback for any field a role leaves out. Without it all three sessions use the shared configuration.
   */
  roles?: Partial<Record<ReviewRole, ReviewRoleConfiguration>>;
}

/** One piece of an earlier review that a targeted re-review looks at again. */
export interface ReviewFocusItem {
  kind: 'finding' | 'draft' | 'posted';
  id: string;
  path: string;
  line: number | null;
  /** What was said (the finding's problem, or the comment text). */
  text: string;
  /** The head the item was written on. */
  sha?: string | null;
}

/** A partial fix, or one that cannot be verified, is not addressed: the evidence says which. */
export type AddressedStatus = 'addressed' | 'not-addressed';

export interface AddressedVerdict {
  status: AddressedStatus;
  evidence: string;
  at: string;
  /** The head commit the verdict was made on. */
  sha?: string | null;
  /** Set by the user rather than by a check. */
  manual?: boolean;
  checkId?: string | null;
}

export interface PostedReviewComment {
  id: string;
  path: string;
  line: number | null;
  body: string;
  findingId?: string | null;
  /** The run the finding belongs to: every run numbers its own findings. */
  runId?: string | null;
  /** The head commit the comment was posted on. */
  sha: string | null;
  postedAt: string;
  ghReviewId: number | null;
  /** The GitHub id of the inline comment (the root of its thread), when it could be read back. */
  ghId: number | null;
  url: string | null;
  /** The line was outside the diff, so the comment went into the review text (or, posted alone, a general comment). */
  inReviewText?: boolean;
  /** First line of the range when the comment covers several lines. */
  startLine?: number | null;
  addressed?: AddressedVerdict | null;
}

/** Whether what a comment or finding points at changed after the commit it was written on. */
export type ReviewItemFreshness = 'current' | 'shifted' | 'invalidated';

/** What a poll of the pull request found: the head now and which items no longer match it. */
export interface ReviewFreshness {
  pr?: ReviewPrDetails;
  headSha: string | null;
  /** The head of the newest completed review. */
  reviewedSha: string | null;
  checkedAt: string;
  /** The head is not the commit the newest completed review looked at. */
  moved: boolean;
  /** Findings by `<runId>:<findingId>`; only the ones that are not current are listed. */
  findings: Record<string, ReviewItemFreshness>;
  drafts: Record<string, ReviewItemFreshness>;
  posted: Record<string, ReviewItemFreshness>;
  /** Files changed since the oldest commit anything was written on. */
  changedFiles: string[];
  /** The comparison could not be read, so nothing is marked. */
  error?: string | null;
}

export interface ReviewSubmissionRecord {
  id: string;
  at: string;
  event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';
  sha: string | null;
  count: number;
  inline: number;
  url: string | null;
  body: string;
}

export interface AddressedCheck {
  id: string;
  state: 'running' | 'done' | 'error' | 'stopped' | 'interrupted';
  createdAt: string;
  finishedAt?: string | null;
  headSha: string | null;
  sessionId: string | null;
  /** Posted comment ids and GitHub thread ids the check looks at. */
  ids: string[];
  answered?: number;
  error?: string | null;
}

/** A review thread on GitHub (inline comments), read from the pull request. */
export interface ReviewThread {
  /** The root comment id. */
  id: number;
  /** The root comment's GraphQL node id: a reply in a pending review needs it. */
  nodeId?: string | null;
  path: string;
  line: number | null;
  /** GitHub no longer places the comment on a line: later commits changed the code under it. */
  outdated: boolean;
  url: string | null;
  author: string | null;
  /** The person's name on GitHub, when known: shown instead of `author`. */
  authorName?: string | null;
  body: string;
  diffHunk?: string;
  createdAt: string | null;
  replies: { author: string | null; authorName?: string | null; body: string; createdAt: string | null; url: string | null }[];
  /** The posted comment of this app the thread started from. */
  postedId: string | null;
  /** The thread was started by the signed-in user (in this app or on GitHub). */
  mine: boolean;
  addressed: AddressedVerdict | null;
}

export interface Finding {
  id: string;
  severity: 'blocker' | 'major' | 'minor' | 'nit' | 'info';
  file: string;
  line?: number | null;
  /** First line of the range the finding (and its suggestion) covers; `line` is the last. Absent for a single line. */
  startLine?: number | null;
  /** The problem in a few words; older runs have none. */
  title?: string;
  problem: string;
  fix?: string;
  /** The exact replacement for lines `startLine`..`line` of the new file: it becomes a GitHub suggestion block. */
  suggestion?: string;
  /** Older name of `suggestion`; readers use `suggestion ?? code`. */
  code?: string;
  /** Other code that explains the finding (the caller, the helper it skips, the test that covers it). */
  related?: FindingSnippet[];
  reviewers?: string[];
}

/** A block of code shown with a finding. */
export interface FindingSnippet {
  file: string;
  startLine?: number | null;
  endLine?: number | null;
  label?: string;
  code: string;
}

export interface ReviewCommentDraft {
  id: string;
  reviewId: string;
  path: string;
  line: number;
  /** First line when the comment covers a range (a multi-line suggestion); `line` is the last. */
  startLine?: number | null;
  body: string;
  findingId?: string | null;
  /** The run the finding belongs to: every run numbers its own findings. */
  runId?: string | null;
  /** The head commit the draft was written on: a newer head asks before it is posted. */
  sha?: string | null;
  createdAt?: string;
  /** The comment in the app-created pending GitHub review. */
  ghId?: number;
  ghBody?: string;
  /** A reply to this GitHub thread (its root comment id) rather than a new thread. */
  inReplyTo?: number | null;
  /** The root comment's GraphQL node id, to add the reply to a pending review. */
  inReplyToNode?: string | null;
}

// ---------- desktop shell bridge ----------

/** What the shell tells the page about the engine it started. */
export interface DesktopEngineInfo {
  port: number;
  token: string;
  dataDir?: string;
  version?: string;
  node?: string;
}

/** The Node the engine runs on (Electron's own unless HOWLNESS_NODE pins another). */
export interface DesktopNodeStatus {
  found: boolean;
  path: string | null;
  version: string | null;
  requirement: string;
  error: string | null;
}

/** The session a desktop notification is about: clicking it opens that session. */
export interface NotificationRef {
  scopeId: string;
  sessionId: string;
}

/**
 * What needs the user's eye, in numbers: the page counts it (the same sessions the rail and the top bar show) and the
 * shell turns it into the taskbar, Dock and tray marks (ADR-0056).
 */
export interface DesktopAttention {
  /** Sessions working now. */
  running: number;
  /** Sessions waiting for the user: a question or a tool permission. */
  waiting: number;
  /** Sessions that finished a turn the user has not read. */
  unread: number;
}

/**
 * `window.howlness`, exposed by the Electron preload script. It is absent in a
 * plain browser, so every caller must treat a missing bridge as "no desktop shell".
 */
export interface DesktopBridge {
  headless: DesktopHeadlessBridge;
  engineInfo(): Promise<DesktopEngineInfo>;
  nodeStatus(): Promise<DesktopNodeStatus>;
  /** Replaces the engine process; the page reloads onto the new one when `onEngineReady` fires. */
  restartEngine(): Promise<void>;
  /** Marks the app on the taskbar (Windows), the Dock (macOS) and the tray; call it again whenever a number changes. */
  setAttention(attention: DesktopAttention): void;
  /** Stores the OpenRouter key encrypted by the OS; an empty key removes it. */
  setApiKey(key: string): Promise<void>;
  /** Stores the DeepSeek key encrypted by the OS; an empty key removes it. */
  setDeepSeekKey(key: string): Promise<void>;
  pickFolder(): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  /** `ref` names the session a click should open; a notification without one only brings the window forward. */
  notify(title: string, body: string, ref?: NotificationRef | null): Promise<void>;
  /** Fires when the user clicks a notification that carried a session. Returns the unsubscribe. */
  onNotificationClick(callback: (ref: NotificationRef) => void): () => void;
  /** Reloads the app window, bypassing the HTTP cache: the way back from a page that came up wrong. */
  reload(): Promise<void>;
  zoom(action: 'in' | 'out' | 'reset'): void;
  onEngineReady(callback: () => void): () => void;
  onEngineFailed(callback: (message: string) => void): () => void;
  /** What the launcher has installed and whether an update is waiting; `managed: false` when no launcher runs the app. */
  updateStatus(): Promise<DesktopUpdateStatus>;
  /** Quits the app and has the launcher start the pending version. */
  applyUpdate(): Promise<void>;
  onUpdateStatus(callback: (status: DesktopUpdateStatus) => void): () => void;
}

/** The launcher's state.json as the page needs it (docs/DISTRIBUTION.md). */
export interface DesktopUpdateStatus {
  managed: boolean;
  /** The version running now (the launcher's `active`). */
  current: string | null;
  /** Downloaded and boot-checked; starts when the app restarts. */
  pending: string | null;
  /** A version that failed and will not be retried until a newer one is published. */
  heldBack: string | null;
  lastError: string | null;
  /** A newer payload exists but needs a newer launcher (`npx howlness@latest`). */
  launcherOutdated: string | null;
}
export * from './keys.js';
export * from './next-actions.js';
export * from './change-state.js';
export * from './refs.js';
export * from './cli-tools.js';
export * from './capabilities.js';
export * from './leaked-tools.js';
export * from './hooks.js';
export * from './feedback.js';
export * from './releases.js';
export * from './settings-defaults.js';
export * from './orchestrationPatterns.js';
export * from './checks.js';

export type { DesktopHeadlessBridge, DesktopHeadlessProgress, HeadlessSendOptions } from './headless-desktop.js';
export * from './costs.js';
