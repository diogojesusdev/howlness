import type {
  BackendId,
  ChangeDetail,
  ChangeLog,
  ChangeRepos,
  ChecksReport,
  ChecksRunResult,
  DeployMode,
  DeployRun,
  DeployWorkflow,
  EngineEvent,
  OpenSpecConfigPatch,
  OpenSpecConfigPayload,
  OpenSpecGlobalStageSettings,
  OpenSpecOverview,
  OpenSpecPrs,
  OpenSpecSaveResult,
  OpenSpecSettingsPayload,
  OpenSpecStageChoice,
  OpenSpecUpdateCheck,
  OpenSpecUpdateResult,
  OpenSpecVersions,
  QuickArchiveResult,
  PrepareReposResult,
  PullRequest,
  RelatedPr,
  RelatedPrCandidates,
  RelatedPrReason,
  RelatedPrs,
  RepoCandidates,
  RepoTarget,
  SessionSummary,
  SpecDetail,
  StagePreview,
  StageStartInput,
} from '@howlness/protocol';
import { api } from '../api';
import { waitingFor } from '../orchestration';
import { store } from '../store.svelte';
import { lastSeen, remember } from './lastSeen';
import { postStage } from './stageStart';

/** The last reads of an OpenSpec view for the page's lifetime, so coming back to a scope or a change paints at once. */
const overviewKey = (scopeId: string) => `client-overview\n${scopeId}`;
const changeKey = (scopeId: string, change: string) => `client-detail\n${scopeId}\n${change}`;

const base = (scopeId: string) => `/api/scopes/${encodeURIComponent(scopeId)}/openspec`;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** One change's detail (files, stage actions, sessions), for any scope. */
export async function fetchChange(scopeId: string, change: string, { fresh = false } = {}): Promise<ChangeDetail> {
  const path = `${base(scopeId)}/changes/${encodeURIComponent(change)}`;
  return fresh ? api.request<ChangeDetail>('GET', path) : api.cachedGet<ChangeDetail>(path);
}

/** What starting a stage would send (prompt, skill, preset, model), for the start dialog. */
export async function previewStage(scopeId: string, change: string, stage: string, input: StageStartInput = {}): Promise<StagePreview> {
  return api.post<StagePreview>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/stages/${encodeURIComponent(stage)}/preview`, input);
}

/**
 * Starts a stage session and lands in the Sessions tab on it. Throws with the
 * engine's reason when the stage cannot start (409: a clash or a closed gate).
 */
export async function startStage(scopeId: string, change: string, stage: string, input: StageStartInput = {}): Promise<SessionSummary> {
  const since = store.navEpoch;
  const session = await postStage(api, scopeId, change, stage, input);
  await landOn(scopeId, session, since);
  return session;
}

/**
 * Starts what the Next button stands for: its stage, or the code checks it names (the ones that can start now), in
 * one Checks session that runs them in parallel, as the Checks strip does. Throws with the engine's reason when nothing can start.
 */
export async function startNext(scopeId: string, detail: ChangeDetail): Promise<void> {
  const next = detail.next;
  if (!next) throw new Error('Nothing is left to start for this change.');
  if (!next.checks) {
    // A stage: its prompt goes to the composer to be edited first, like every other stage button.
    await openStageDraft(scopeId, detail.id, next.name);
    return;
  }
  await startChecks(scopeId, detail, next.checks);
}

/**
 * Runs the named code checks that can start now in one Checks session and lands on it, as the Checks strip's Run does.
 * A check with a stage button of its own starts only when that button would; one without starts when the engine says so.
 */
export async function startChecks(scopeId: string, detail: ChangeDetail, checks: string[]): Promise<void> {
  const names = checks.filter((name) => {
    const action = detail.actions.find((item) => item.name === name);
    return action ? action.enabled && !action.running : true;
  });
  await startCheckSession(scopeId, detail.id, names);
}

/** Starts the named checks of a change in one Checks session and opens it; `notes` go to every check. */
export async function startCheckSession(scopeId: string, change: string, names: string[], notes?: string): Promise<void> {
  const since = store.navEpoch;
  const result = await runChecks(scopeId, change, names, notes);
  if (!result.started.length && result.refused.length) throw new Error(result.refused.map((item) => `${item.name}: ${item.reason}`).join('\n'));
  for (const session of result.started) store.upsertSession(session);
  if (result.refused.length) store.toast('error', result.refused.map((item) => `${item.name}: ${item.reason}`).join('\n'));
  if (result.started[0]) await landOn(scopeId, result.started[0], since);
}

/** The global per-stage model, effort and context of one backend, and the stages they can be set for. */
export async function fetchGlobalStageSettings(backend?: BackendId): Promise<OpenSpecGlobalStageSettings> {
  const query = backend ? `?backend=${encodeURIComponent(backend)}` : '';
  return api.get<OpenSpecGlobalStageSettings>(`/api/openspec/stage-settings${query}`);
}

/** Sets (or, with null, clears) the global choice of some stages for one backend. */
export async function saveGlobalStageSettings(stageSettings: Record<string, OpenSpecStageChoice | null>, backend?: BackendId): Promise<OpenSpecGlobalStageSettings> {
  return api.put<OpenSpecGlobalStageSettings>('/api/openspec/stage-settings', { stageSettings, ...(backend ? { backend } : {}) });
}

/** One workspace's settings (its stage choices for one backend, and the global ones they fall back to). */
export async function fetchScopeSettings(scopeId: string, backend?: BackendId): Promise<OpenSpecSettingsPayload> {
  const query = backend ? `?backend=${encodeURIComponent(backend)}` : '';
  return api.get<OpenSpecSettingsPayload>(`${base(scopeId)}/settings${query}`);
}

/** Sets (or, with null, clears) the choice of some stages for one workspace and backend. */
export async function saveScopeStageSettings(scopeId: string, stageSettings: Record<string, OpenSpecStageChoice | null>, backend?: BackendId): Promise<OpenSpecSettingsPayload> {
  return api.put<OpenSpecSettingsPayload>(`${base(scopeId)}/settings`, { stageSettings, ...(backend ? { backend } : {}) });
}

/** "Apply anyway": stored per change, so the review gate stays open for it. */
export async function setReviewOverride(scopeId: string, change: string, on: boolean): Promise<void> {
  await api.post(`${base(scopeId)}/changes/${encodeURIComponent(change)}/review-override`, { on });
}

/** Saves an artifact in a scope; throws the engine's message (a 409 says the file changed on disk). */
export async function saveArtifact(scopeId: string, path: string, text: string, etag: string, force = false): Promise<OpenSpecSaveResult> {
  return api.put<OpenSpecSaveResult>(`${base(scopeId)}/file`, { path, text, etag, force });
}

/** The scope's change list (and specs), for pickers outside the OpenSpec tab. */
export async function fetchOverview(scopeId: string, { fresh = false } = {}): Promise<OpenSpecOverview> {
  const path = base(scopeId);
  return fresh ? api.request<OpenSpecOverview>('GET', path) : api.cachedGet<OpenSpecOverview>(path);
}

/**
 * Runs `reload` (debounced) whenever the engine says something under the
 * scope's openspec/ changed, or one of its tagged sessions changed state.
 */
export function onOpenSpecChanged(scopeId: string, reload: (change: string | null) => void, delayMs = 200): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let changes = new Set<string | null>();
  const unsubscribe = store.onEvent((event) => {
    if (event.type !== 'openspec.changed' || event.scopeId !== scopeId) return;
    changes.add(event.change ?? null);
    if (timer) clearTimeout(timer);
    // A local event (seq 0, `store.refreshOpenSpec`) is not a burst of file changes: nothing to wait for.
    timer = setTimeout(() => {
      timer = null;
      const batch = changes;
      changes = new Set();
      reload(batch.size === 1 ? [...batch][0] ?? null : null);
    }, event.seq === 0 ? 0 : delayMs);
  });
  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
  };
}

/** One change's detail kept fresh by `openspec.changed`, for views outside the OpenSpec tab. */
export class ChangeWatch {
  detail = $state<ChangeDetail | null>(null);
  error = $state<string | null>(null);
  #scopeId = '';
  #change = '';

  attach(scopeId: string, change: string): () => void {
    if (scopeId !== this.#scopeId || change !== this.#change) {
      // Paint the change's last read at once (the load below still refreshes it) instead of the "Reading the change…"
      // spinner on every revisit.
      this.detail = lastSeen<ChangeDetail>(changeKey(scopeId, change));
      this.error = null;
    }
    this.#scopeId = scopeId;
    this.#change = change;
    void this.load();
    return onOpenSpecChanged(scopeId, (changed) => {
      if (!changed || changed === this.#change || changed === this.detail?.name) void this.load();
    });
  }

  async load(): Promise<void> {
    const scopeId = this.#scopeId;
    const change = this.#change;
    if (!scopeId || !change) return;
    try {
      const detail = await fetchChange(scopeId, change);
      if (scopeId !== this.#scopeId || change !== this.#change) return;
      this.detail = remember(changeKey(scopeId, change), detail);
      this.error = null;
    } catch (error) {
      if (scopeId === this.#scopeId && change === this.#change) this.error = message(error);
    }
  }
}

/** "New change": creates the change, starts Propose with the description and selects that session. */
export async function newChange(scopeId: string, description: string, id: string | null, input: StageStartInput = {}): Promise<{ change: string; session: SessionSummary }> {
  const since = store.navEpoch;
  const created = await api.post<{ change: string; session: SessionSummary }>(`${base(scopeId)}/changes`, { ...input, description, id: id || undefined });
  await landOn(scopeId, created.session, since);
  return created;
}

/** The change's Change Master, started when it has none, selected in the Sessions tab. */
export async function openChangeMaster(scopeId: string, change: string): Promise<SessionSummary> {
  const since = store.navEpoch;
  const { session } = await api.post<{ session: SessionSummary; created: boolean }>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/change-master`, {});
  await landOn(scopeId, session, since);
  return session;
}

/** The Change Master of a change among the store's sessions (not archived), or null. */
export const changeMasterOf = (scopeId: string, change: string): SessionSummary | null => store.sessionIndex.changeMaster(scopeId, change);

/** A session waiting on a question is still mid-turn for the engine, but it waits on the user. */
export const liveState = (session: SessionSummary): 'running' | 'needs' | null => {
  if (session.archivedAt) return null;
  if (session.state === 'needs' || (session.hasQuestions && session.state === 'running')) return 'needs';
  return session.state === 'running' ? 'running' : null;
};

/** The sessions a lead (Workspace Master or Change Master) is waiting for: see `waitingFor`. */
export function workspaceMasterWaiting(workspaceMaster: SessionSummary): SessionSummary[] {
  return waitingFor(workspaceMaster, store.sessionIndex.all);
}

/** Which code checks of a change are fresh, out of date or never ran. */
export async function fetchChecks(scopeId: string, change: string): Promise<ChecksReport> {
  return api.cachedGet<ChecksReport>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/checks`, 8000);
}

/**
 * The check stages the Checks strip lists for each change (custom check stages included), so the
 * step menus leave out what the strip already offers.
 */
class CheckNames {
  #byChange = $state<Record<string, string[]>>({});
  names(scopeId: string, change: string): string[] {
    return this.#byChange[`${scopeId}\n${change}`] ?? [];
  }
  set(scopeId: string, change: string, names: string[]): void {
    const key = `${scopeId}\n${change}`;
    if (this.#byChange[key]?.join('\n') !== names.join('\n')) this.#byChange[key] = names;
  }
}
export const checkNames = new CheckNames();

/** Starts the picked checks in one Checks session that runs them in parallel and writes one combined report (ADR-0090). */
export async function runChecks(scopeId: string, change: string, names: string[], notes?: string): Promise<ChecksRunResult> {
  return api.post<ChecksRunResult>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/checks`, { names, ...(notes?.trim() ? { notes: notes.trim() } : {}) });
}

/** The questions, decisions and corrections of a change. */
export async function fetchChangeLog(scopeId: string, change: string): Promise<ChangeLog> {
  return api.cachedGet<ChangeLog>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/log`);
}

/** `openspec archive <change> --json -y`; a 409 says why it cannot run now. */
export async function quickArchive(scopeId: string, change: string): Promise<QuickArchiveResult> {
  return api.post<QuickArchiveResult>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/archive`, {});
}

/** The CLI and the store's skill version (local only). */
export async function fetchVersions(scopeId: string): Promise<OpenSpecVersions> {
  return api.cachedGet<OpenSpecVersions>(`${base(scopeId)}/versions`);
}

/** The CLI's update check and the versions on npm (uses the network). */
export async function checkUpdates(scopeId: string): Promise<OpenSpecUpdateCheck> {
  return api.post<OpenSpecUpdateCheck>(`${base(scopeId)}/versions/check`, {});
}

/** Rewrites the store's OpenSpec skills with that version's `openspec update`. */
export async function updateStoreSkills(scopeId: string, version: string): Promise<OpenSpecUpdateResult> {
  return api.post<OpenSpecUpdateResult>(`${base(scopeId)}/versions/update-store`, { version, confirm: true });
}

/** Runs the CLI's own update command. */
export async function updateCli(scopeId: string): Promise<OpenSpecUpdateResult> {
  return api.post<OpenSpecUpdateResult>(`${base(scopeId)}/versions/update-cli`, { confirm: true });
}

/** Settings → OpenSpec: the app-wide stage prompts, skills, custom stages and shipped stage switches. */
export async function fetchOpenSpecConfig(): Promise<OpenSpecConfigPayload> {
  return api.get<OpenSpecConfigPayload>('/api/openspec/config');
}

/** Saves a patch of the app-wide OpenSpec configuration and returns the whole configuration. */
export async function saveOpenSpecConfig(patch: OpenSpecConfigPatch): Promise<OpenSpecConfigPayload> {
  return api.put<OpenSpecConfigPayload>('/api/openspec/config', patch);
}

/** The change's code repos, its branch, their worktrees and pull requests (Phase 4.1). */
export async function fetchRepos(scopeId: string, change: string): Promise<ChangeRepos> {
  return api.cachedGet<ChangeRepos>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/repos`, 10_000);
}

export function fetchRepoCandidates(scopeId: string): Promise<RepoCandidates> {
  return api.get<RepoCandidates>(`${base(scopeId)}/repo-candidates`);
}

export function fetchProposalRepoCandidates(scopeId: string, change: string): Promise<RepoCandidates> {
  return api.get<RepoCandidates>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/repo-candidates`);
}

/** Replaces the repos one change works in (an empty list forgets the choice). */
export async function saveChangeRepos(scopeId: string, change: string, repos: RepoTarget[]): Promise<ChangeRepos> {
  return api.put<ChangeRepos>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/repos`, { repos });
}

/** Stores one repo of the workspace's deploy mode ('push' or 'manual'); every change that touches it reads the same answer. */
export async function saveDeployMode(scopeId: string, change: string, target: RepoTarget, deployMode: DeployMode): Promise<ChangeRepos> {
  return api.put<ChangeRepos>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/repos/deploy-mode`, { target, deployMode });
}

/** Marks or clears a change's repo as manually deployed (covers the branch head pushed now). */
export async function saveManualDeploy(scopeId: string, change: string, target: RepoTarget, deployed: boolean): Promise<ChangeRepos> {
  return api.put<ChangeRepos>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/repos/deployed`, { target, deployed });
}

/** The repo's GitHub Actions workflows that can be dispatched by hand, with their inputs; `reason` says why none can be listed. */
export function fetchDeployWorkflows(scopeId: string, change: string, name: string): Promise<{ workflows: DeployWorkflow[]; reason: string | null }> {
  return api.get<{ workflows: DeployWorkflow[]; reason: string | null }>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/repos/workflows?name=${encodeURIComponent(name)}`);
}

/** Remembers (or clears, with null) the manual-deploy workflow and the inputs last given for one repo of a change. */
export function saveDeployWorkflow(scopeId: string, change: string, name: string, workflow: string | null, inputs: Record<string, string> = {}): Promise<ChangeRepos> {
  return api.put<ChangeRepos>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/repos/deploy-workflow`, { name, workflow, inputs });
}

/** Starts the manual-deploy workflow on the change's branch; the run id (when GitHub reports it) is followed by its status. */
export function runDeployWorkflow(scopeId: string, change: string, name: string, workflow: string, inputs: Record<string, string>): Promise<{ runId: number | null; url: string | null; ref: string }> {
  return api.post<{ runId: number | null; url: string | null; ref: string }>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/repos/deploy-run`, { name, workflow, inputs });
}

/** One run of the manual-deploy workflow: its status, conclusion and GitHub address. */
export function fetchDeployRun(scopeId: string, change: string, name: string, runId: number): Promise<DeployRun> {
  return api.get<DeployRun>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/repos/deploy-run/${runId}?name=${encodeURIComponent(name)}`);
}

/** The pull requests the change depends on, with their state; `fresh` skips the engine's short cache (the refresh button). */
export async function fetchRelatedPrs(scopeId: string, change: string, fresh = false): Promise<RelatedPrs> {
  return api.get<RelatedPrs>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/related-prs${fresh ? '?fresh=1' : ''}`);
}

export async function addRelatedPr(scopeId: string, change: string, pr: RelatedPr): Promise<RelatedPrs> {
  return api.post<RelatedPrs>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/related-prs`, { host: pr.host, repo: pr.repo, number: pr.number });
}

export async function removeRelatedPr(scopeId: string, change: string, pr: RelatedPr): Promise<RelatedPrs> {
  return api.post<RelatedPrs>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/related-prs/remove`, { host: pr.host, repo: pr.repo, number: pr.number });
}

/** The open pull requests of a repo, to pick one from; with a change, `hints` says which ones look related to it and why. */
export async function fetchOpenPrs(scopeId: string, host: string, repo: string, change?: string): Promise<{ prs: PullRequest[]; hints: Record<number, RelatedPrReason[]> }> {
  const query = new URLSearchParams({ host, repo, ...(change ? { change } : {}) });
  const answer = await api.get<{ prs: PullRequest[]; hints?: Record<number, RelatedPrReason[]> }>(`${base(scopeId)}/related-prs/open?${query}`);
  return { prs: answer.prs, hints: answer.hints ?? {} };
}

/** Open pull requests that look related to the change (same branch, a key, a mention), best first; `fresh` skips the engine's cache. */
export async function fetchRelatedCandidates(scopeId: string, change: string, fresh = false): Promise<RelatedPrCandidates> {
  return api.get<RelatedPrCandidates>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/related-prs/candidates${fresh ? '?fresh=1' : ''}`);
}

/** Creates the change's missing worktrees on its branch, or just one repo's when `name` is given. */
export async function prepareRepos(scopeId: string, change: string, name?: string): Promise<PrepareReposResult> {
  return api.post<PrepareReposResult>(`${base(scopeId)}/changes/${encodeURIComponent(change)}/repos/prepare`, name ? { name } : {});
}

/** The pull request of each active change's branch in the store's repo, for the change list. */
export async function fetchChangePrs(scopeId: string): Promise<OpenSpecPrs> {
  return api.get<OpenSpecPrs>(`${base(scopeId)}/prs`);
}

/** Adds a change's target repo as a howlness repo or folder, without leaving the scope the user is in. */
export async function addTargetScope(input: { kind: 'folder'; path: string } | { kind: 'repo'; host: string; repo: string }): Promise<void> {
  await api.post('/api/scopes', input);
  await store.refreshState();
}

/** Adds the session and opens it, unless the user went somewhere else since `since` (the store's `navEpoch` before the wait). */
async function landOn(scopeId: string, session: SessionSummary, since: number): Promise<void> {
  store.upsertSession(session);
  await store.openSession(scopeId, session.id, 'expand', since);
  void store.refreshState();
}

/**
 * A stage button: compose the prompt now (the engine's `preview`), put it in the draft composer to be edited, and start
 * nothing. The session, its stage tag and the engine's gates all happen when the user sends it.
 */
export async function openStageDraft(scopeId: string, change: string, stage: string, notes?: string): Promise<void> {
  // The click claims the place: a Change Master still opening from an earlier click must not land over it and, by
  // moving the epoch, drop this prompt without a word.
  const since = ++store.navEpoch;
  const preview = await previewStage(scopeId, change, stage, notes ? { notes } : {});
  if (since !== store.navEpoch) return;
  store.openStageDraft({
    scopeId,
    change,
    stage,
    prompt: preview.prompt,
    fullPrompt: preview.fullPrompt,
    followUp: preview.followUp?.reason ?? null,
    enabled: preview.enabled,
    waitText: preview.waitText,
    // The stage's skill, so the composer shows the session will run with it rather than with "auto".
    skill: preview.skill,
    // The stage's own session setup, so the new normal session starts on what the stage asks for (its persona is
    // visible and can be changed in the composer, never the hidden preset of the session the button was clicked in).
    presetId: preview.presetId,
    model: preview.model,
    thinking: preview.thinking,
    contextTier: preview.contextTier,
    contextLimit: preview.contextLimit,
  });
}

/** What the right side of the OpenSpec tab shows. */
export type OpenSpecView = { kind: 'change'; id: string } | { kind: 'spec'; id: string } | null;

export const INSTALL_COMMAND = 'npm install -g @fission-ai/openspec@latest';

const viewKey = (scopeId: string) => `howlness.openspec.${scopeId}`;

function readView(scopeId: string): OpenSpecView {
  try {
    const value = JSON.parse(localStorage.getItem(viewKey(scopeId)) ?? 'null') as OpenSpecView;
    if (value && (value.kind === 'change' || value.kind === 'spec') && typeof value.id === 'string') return value;
  } catch {
    // a broken entry just means no selection
  }
  return null;
}

/**
 * Client state of the OpenSpec tab for the active scope: the change list, the
 * open change or spec, kept fresh by `openspec.changed`
 * events. The selection is remembered per scope.
 */
class OpenSpecClient {
  scopeId = $state<string | null>(null);
  overview = $state<OpenSpecOverview | null>(null);
  loading = $state(false);
  error = $state<string | null>(null);
  view = $state<OpenSpecView>(null);
  detail = $state<ChangeDetail | null>(null);
  spec = $state<SpecDetail | null>(null);
  detailLoading = $state(false);
  detailError = $state<string | null>(null);
  /** Bumped on every refresh so views that fetch on their own (the delta) reload too. */
  revision = $state(0);

  #unsubscribe: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  /** Start showing a scope; returns the detach function for the component's effect. */
  attach(scopeId: string): () => void {
    if (!this.#unsubscribe) this.#unsubscribe = store.onEvent((event) => this.#onEvent(event));
    if (this.scopeId !== scopeId) {
      this.scopeId = scopeId;
      this.view = readView(scopeId);
      // Paint what was last read for this scope at once and refresh it in place (stale-while-revalidate): switching
      // back to an OpenSpec workspace used to blank overview and detail and show the spinners again for the whole
      // re-read, though the window had just shown that exact change.
      this.overview = lastSeen<OpenSpecOverview>(overviewKey(scopeId));
      this.spec = null;
      this.detail = this.view?.kind === 'change' ? lastSeen<ChangeDetail>(changeKey(scopeId, this.view.id)) : null;
    }
    if (this.view) this.detail ??= this.view.kind === 'change' ? lastSeen<ChangeDetail>(changeKey(scopeId, this.view.id)) : null;
    void this.load();
    if (this.view) void this.loadView();
    return () => {
      if (this.#timer) clearTimeout(this.#timer);
      this.#timer = null;
    };
  }

  async load(): Promise<void> {
    const scopeId = this.scopeId;
    if (!scopeId) return;
    this.loading = !this.overview;
    try {
      const overview = await fetchOverview(scopeId);
      if (scopeId !== this.scopeId) return;
      this.overview = remember(overviewKey(scopeId), overview);
      this.error = null;
      if (!this.view) {
        const first = overview.changes[0];
        if (first) await this.open({ kind: 'change', id: first.id });
      }
    } catch (error) {
      if (scopeId === this.scopeId) this.error = message(error);
    } finally {
      if (scopeId === this.scopeId) this.loading = false;
    }
  }

  async open(view: OpenSpecView): Promise<void> {
    if (!this.scopeId) return;
    this.view = view;
    localStorage.setItem(viewKey(this.scopeId), JSON.stringify(view));
    if (view?.kind !== 'change') this.detail = null;
    else this.detail = lastSeen<ChangeDetail>(changeKey(this.scopeId, view.id));
    if (view?.kind !== 'spec') this.spec = null;
    await this.loadView();
  }

  async loadView(): Promise<void> {
    const scopeId = this.scopeId;
    const view = this.view;
    if (!scopeId || !view) return;
    const same = (view.kind === 'change' && this.detail?.id === view.id) || (view.kind === 'spec' && this.spec?.id === view.id);
    this.detailLoading = !same;
    try {
      if (view.kind === 'change') {
        const detail = await fetchChange(scopeId, view.id);
        if (this.view === view) this.detail = remember(changeKey(scopeId, view.id), detail);
      } else {
        const spec = await api.get<SpecDetail>(`${base(scopeId)}/specs/${encodeURIComponent(view.id)}`);
        if (this.view === view) this.spec = spec;
      }
      if (this.view === view) this.detailError = null;
    } catch (error) {
      if (this.view !== view) return;
      this.detailError = message(error);
      if (view.kind === 'change') this.detail = null;
      else this.spec = null;
    } finally {
      if (this.view === view) this.detailLoading = false;
    }
  }

  async refresh(): Promise<void> {
    if (this.scopeId) api.invalidateReads(base(this.scopeId));
    this.revision += 1;
    await Promise.all([this.load(), this.loadView()]);
  }

  /** Saves an artifact; throws with the engine's message (a 409 says the file changed on disk). */
  async save(path: string, text: string, etag: string, force = false): Promise<OpenSpecSaveResult> {
    if (!this.scopeId) throw new Error('No scope');
    const saved = await api.put<OpenSpecSaveResult>(`${base(this.scopeId)}/file`, { path, text, etag, force });
    await this.refresh();
    return saved;
  }

  #onEvent(event: EngineEvent): void {
    if (event.type !== 'openspec.changed' || event.scopeId !== this.scopeId) return;
    // Several events in a row (an agent writing files) become one refresh.
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (!event.openspec) {
        this.overview = null;
        if (this.scopeId) remember(overviewKey(this.scopeId), null);
        return;
      }
      void this.refresh();
    }, 200);
  }
}

export const openspec = new OpenSpecClient();
