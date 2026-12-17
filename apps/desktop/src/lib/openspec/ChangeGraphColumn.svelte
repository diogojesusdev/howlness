<script lang="ts">
import type { ChangeNextSteps, ChangeReport, ChangeRepos as ChangeReposData, ChecksReport, LocalEnvStatus, OpenSpecOverview, OpenSpecStep, RelatedPrs as RelatedPrsData, StageAction } from '@howlness/protocol';
import { api } from '../api';
import Spinner from '../components/Spinner.svelte';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import ArtifactOverlay from './ArtifactOverlay.svelte';
import ChangeGraph from './ChangeGraph.svelte';
import ChangeRepos from './ChangeRepos.svelte';
import ChecksStrip from './ChecksStrip.svelte';
import FilesRow from './FilesRow.svelte';
import QuickArchive from './QuickArchive.svelte';
import RelatedPrs from './RelatedPrs.svelte';
import StepMenu, { type StepMenuItem } from './StepMenu.svelte';
import TaskChecklist from './TaskChecklist.svelte';
import {
  changeGraph, engineNext, focusNode, graphNext, laneHue, laneOf, linkId, menuStepOf, nodeById, repoId, STATE_WORD, TRACK_ID, TRUNK_HUE,
  type GraphAction, type GraphState,
} from './changeGraph';
import { changeOf } from './changeOf';
import { pickedChange } from './changePick';
import { clarifyQuestions } from './clarifyQuestions';
import type { CodeFocus } from './codeFocus';
import { fetchEnv } from './envApi';
import { lastSeen, remember } from './lastSeen';
import { needsByChange } from './needs';
import {
  ChangeWatch, checkNames, fetchChecks, fetchOverview, fetchRelatedPrs, fetchRepos, onOpenSpecChanged, openStageDraft, setReviewOverride, startChecks, startNext,
} from './openspec.svelte';
import { progressView } from './progress.svelte';
import { stageActionLabel, stageIconName } from './stageStyle';
import { actionHint, menuActions } from './steps';
import './openspec.css';

/**
 * The Change graph tab of the side panel: a change drawn as a git graph (one branch per code repo, the same steps on
 * every branch), meant to take over from OpenSpec progress with everything it does. On top, as there: the change's
 * title, the changes that wait for you, Next, the OpenSpec artifacts and the Code bar (environment, adding repos,
 * Prepare, suggestions). Then the graph: hovering an item says how it stands, picking it opens the step panel under the
 * graph, a zoom on that one item built from OpenSpec progress's own parts (the step rail's row and ⋯ menu, the task
 * bar, the Checks, a repo's line, its services and links, its pull request line, Related PRs), so they look and work
 * the same.
 *
 * It picks the change the way OpenSpec progress does (the active session's change, else the last pick, else the newest)
 * and tells the scope the same, so either tab can be on screen alone. The facts that cost a read of GitHub or the
 * cluster are read only while the tab is on screen; the last ones read stay drawn meanwhile.
 */
let { scopeId, visible }: { scopeId: string; visible: boolean } = $props();

/** GitHub and the cluster are asked this often while the tab is on screen. */
const POLL_MS = 90_000;

// ---- Which change: the same choice as OpenSpec progress (ChangeProgressColumn). ----
let overview = $state<OpenSpecOverview | null>(null);
let overviewError = $state<string | null>(null);

async function loadOverview(id: string) {
  try {
    const next = await fetchOverview(id);
    if (id !== scopeId) return;
    overview = remember(`overview\n${id}`, next);
    overviewError = null;
  } catch (error) {
    if (id === scopeId) overviewError = error instanceof Error ? error.message : String(error);
  }
}

$effect(() => {
  const id = scopeId;
  overview = lastSeen<OpenSpecOverview>(`overview\n${id}`);
  void loadOverview(id);
  return onOpenSpecChanged(id, () => void loadOverview(id), 250);
});

// A session started for a change brings its change into view (once per session, so a manual pick sticks).
let followed = '';
$effect(() => {
  const session = store.activeSession;
  const name = session?.scopeId === scopeId ? changeOf(session, store.app?.sessions ?? []) : null;
  const key = name ? `${session!.id}|${name}` : '';
  if (key === followed) return;
  followed = key;
  if (name) progressView.choose(scopeId, name, false);
});

const change = $derived(pickedChange(progressView.pick(scopeId), overview?.changes ?? [], overview?.archived ?? []));

// The scope header and the Retro tab follow the change on screen.
$effect(() => {
  const summary = overview?.changes.find((item) => item.id === change) ?? overview?.archived.find((item) => item.id === change) ?? null;
  // OpenSpec progress (mounted beside this tab) sets the same value from the same choice.
  progressView.current = summary ? { scopeId, change: summary } : null;
});

const watch = new ChangeWatch();
$effect(() => {
  const id = change;
  if (!id) return;
  return watch.attach(scopeId, id);
});
const detail = $derived(watch.detail && watch.detail.id === change ? watch.detail : null);

/** Sessions per change that wait for the user (a question or an approval). */
const needs = $derived(needsByChange(store.app?.sessions ?? [], scopeId));
const othersNeeding = $derived([...needs.keys()].filter((item) => item !== change && overview?.changes.some((summary) => summary.id === item)));

// Clarify's questions and answers: picking Propose offers them; the scope draws them beside the chat.
const clarifyText = $derived.by(() => {
  if (!detail) return '';
  const path = detail.artifacts.find((item) => item.id === 'clarify')?.paths[0];
  return detail.documents.find((doc) => (path ? doc.path === path : doc.name === 'clarify.md'))?.text ?? '';
});
const questions = $derived(clarifyQuestions(clarifyText));
const detailId = $derived(detail?.id ?? null);
$effect(() => {
  progressView.clarifications = detailId ? { scopeId, change: detailId, questions } : null;
  return () => { progressView.clarifications = null; };
});
const qaOpen = $derived(progressView.openQa?.scopeId === scopeId && progressView.openQa.change === detail?.id);

// The step menus leave out what the Checks offer: read the change's check names once.
$effect(() => {
  const id = scopeId;
  const name = detail?.id;
  if (!name || checkNames.names(id, name).length > 0) return;
  let alive = true;
  fetchChecks(id, name).then((report) => { if (alive) checkNames.set(id, name, report.checks.map((check) => check.name)); }, () => {});
  return () => { alive = false; };
});

// ---- What the graph is drawn from. ----
let repos = $state<ChangeReposData | null>(null);
let report = $state<ChangeReport | null>(null);
let next = $state<ChangeNextSteps | null>(null);
let env = $state<LocalEnvStatus | null>(null);
let checks = $state<ChecksReport | null>(null);
let related = $state<RelatedPrsData | null>(null);

const cacheKey = (kind: string, id: string, name: string) => `graph-${kind}\n${id}\n${name}`;

$effect(() => {
  const id = scopeId;
  const name = change;
  if (!name) return;
  // Never blank on a change switch or a remount: the last reads of this change stay drawn until new ones land.
  repos = lastSeen<ChangeReposData>(cacheKey('repos', id, name));
  report = lastSeen<ChangeReport>(cacheKey('report', id, name));
  next = lastSeen<ChangeNextSteps>(cacheKey('next', id, name));
  env = lastSeen<LocalEnvStatus>(cacheKey('env', id, name));
  checks = lastSeen<ChecksReport>(cacheKey('checks', id, name));
  related = lastSeen<RelatedPrsData>(cacheKey('related', id, name));
  if (!visible) return;
  let alive = true;
  const base = `/api/scopes/${encodeURIComponent(id)}/openspec/changes/${encodeURIComponent(name)}`;
  const load = (withGitHub: boolean) => Promise.allSettled([
    fetchRepos(id, name).then((value) => { if (alive) repos = remember(cacheKey('repos', id, name), value); }),
    api.get<ChangeNextSteps>(`${base}/next-steps`).then((value) => { if (alive) next = remember(cacheKey('next', id, name), value); }),
    fetchEnv(id, name).then((value) => { if (alive) env = remember(cacheKey('env', id, name), value); }),
    fetchChecks(id, name).then((value) => { if (alive) checks = remember(cacheKey('checks', id, name), value); }),
    ...(withGitHub ? [
      api.get<ChangeReport>(`${base}/report`).then((value) => { if (alive) report = remember(cacheKey('report', id, name), value); }),
      fetchRelatedPrs(id, name).then((value) => { if (alive) related = remember(cacheKey('related', id, name), value); }),
    ] : []),
  ]);
  void load(true);
  const timer = setInterval(() => { if (!document.hidden) void load(true); }, POLL_MS);
  // A file or a session of this change moved: the local facts are cheap, GitHub waits for its own tick.
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === name) void load(false); }, 500);
  return () => {
    alive = false;
    clearInterval(timer);
    stop();
  };
});

const graph = $derived(detail ? changeGraph({ detail, repos, report, next, env, checks, related }) : null);
const nextStep = $derived(detail ? graphNext(next, detail) ?? engineNext(detail) : null);

// ---- The picked item: a dot, a repo's name, a link line or a related pull request. ----
let picked = $state<{ change: string; id: string } | null>(null);
const selectedId = $derived.by(() => {
  if (!graph) return null;
  const own = picked && picked.change === change ? picked.id : null;
  if (own && (nodeById(graph, own) || zoomOf(own))) return own;
  return focusNode(graph, nextStep?.stage ?? null)?.id ?? null;
});
let anchor = $state<number | null>(null);

type Zoom = {
  where: string;
  hue: string;
  label: string;
  state: GraphState;
  running: boolean;
  text: string;
  actions: GraphAction[];
  step: OpenSpecStep | null;
  body: 'propose' | 'review' | 'apply' | 'commit' | 'none' | 'related' | { code: Extract<CodeFocus, { part: 'repo' }> };
  lane: string | null;
};

function zoomOf(id: string): Zoom | null {
  if (!graph) return null;
  const node = nodeById(graph, id);
  if (node) {
    const lane = laneOf(graph, id);
    const step = node.id.slice(node.id.indexOf(':') + 1);
    const code = (show: 'env' | 'pr' | 'head') => (lane ? { code: { part: 'repo' as const, repo: lane.name, show } } : 'none' as const);
    const body: Zoom['body'] = id === 'trunk:Propose' ? 'propose'
      : id === 'trunk:Review' ? 'review'
        : step === 'Apply' ? 'apply'
          : step === 'Commit' ? 'commit'
            : step === 'Link' ? code('env')
              : step === 'PR' ? code('pr')
                : step === 'Push' ? code('head')
                  : 'none';
    return {
      where: lane?.name ?? 'Change', hue: lane ? laneHue(lane.index) : TRUNK_HUE, label: node.label, state: node.state, running: node.running,
      text: node.detail, actions: node.actions, step: menuStepOf(id), body, lane: lane?.name ?? null,
    };
  }
  const laneIndex = graph.lanes.findIndex((lane) => repoId(lane.name) === id);
  if (laneIndex >= 0) {
    const lane = graph.lanes[laneIndex]!;
    const current = lane.nodes.find((item) => item.state !== 'done' && item.state !== 'todo') ?? null;
    const ahead = lane.nodes.find((item) => item.state === 'todo') ?? null;
    return {
      where: lane.name, hue: laneHue(laneIndex), label: 'Repo', state: current?.state ?? (ahead ? 'current' : 'done'), running: false,
      text: current ? `Now at ${current.label}: ${current.detail}` : ahead ? `Next on this branch: ${ahead.label}. ${ahead.detail}` : 'Every step of this branch is done.',
      actions: [], step: null,
      body: { code: { part: 'repo', repo: lane.name, show: 'all' } }, lane: lane.name,
    };
  }
  for (const [index, lane] of graph.lanes.entries()) {
    for (const [to, ids] of Object.entries(lane.linkIds)) {
      if (linkId(lane.name, to) !== id) continue;
      return {
        where: `${lane.name} → ${to}`, hue: laneHue(index), label: 'Link', state: 'done', running: false,
        text: `${lane.name} calls ${to} on this computer. Unlinking puts the setting back to what it was.`, actions: [], step: null,
        body: { code: { part: 'repo', repo: lane.name, show: 'env', links: ids } }, lane: lane.name,
      };
    }
  }
  const pr = graph.related.find((item) => item.id === id);
  if (pr) return { where: pr.label, hue: 'var(--muted)', label: 'Related PR', state: pr.state, running: false, text: pr.detail, actions: [{ kind: 'url', url: pr.url, label: 'Open on GitHub' }], step: null, body: 'related', lane: null };
  if (id === TRACK_ID) {
    return {
      where: 'Change', hue: TRUNK_HUE, label: 'Related PRs', state: 'todo', running: false,
      text: 'Pull requests of other repos this change waits for (a library or an API that must merge first). Sync waits for them too.',
      actions: [], step: null, body: 'related', lane: null,
    };
  }
  return null;
}

const zoom = $derived(selectedId ? zoomOf(selectedId) : null);

function pick(id: string): void {
  if (change) picked = { change, id };
}

// ---- Actions. ----
let busy = $state<string | null>(null);

async function run(action: GraphAction): Promise<void> {
  if (!change || !detail || busy) return;
  busy = action.label;
  try {
    if (action.kind === 'stage') await openStageDraft(scopeId, change, action.stage);
    else if (action.kind === 'session') await store.openSession(scopeId, action.sessionId);
    else if (action.kind === 'url') await openExternal(action.url);
    else await startChecks(scopeId, detail, [action.name]);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

let startingNext = $state(false);
async function runNext(): Promise<void> {
  if (!detail || !nextStep || startingNext) return;
  startingNext = true;
  try {
    if (nextStep.runsChecks) await startNext(scopeId, detail);
    else if (nextStep.stage) await openStageDraft(scopeId, detail.id, nextStep.stage);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    startingNext = false;
  }
}

/** The ⋯ menu of a step, as OpenSpec progress's step rail has it: every stage of that step, and Quick archive on Archive. */
let quickArchive = $state(false);
$effect(() => { void change; quickArchive = false; });

function menuItems(step: OpenSpecStep | null): StepMenuItem[] {
  if (!detail || !step || detail.archived) return [];
  const pickStage = (action: StageAction) => {
    if (action.running) void store.openSession(scopeId, action.running.sessionId);
    else if (action.enabled) void openStageDraft(scopeId, detail.id, action.name).catch((error) => store.toast('error', error instanceof Error ? error.message : String(error)));
  };
  const items: StepMenuItem[] = menuActions(detail.actions, step, detail.next?.name, checkNames.names(scopeId, detail.id)).map((action) => ({
    label: stageActionLabel(action.name),
    icon: action.icon,
    iconName: stageIconName(action.name),
    hint: actionHint(action),
    disabled: !action.enabled && !action.running,
    title: action.running
      ? `${stageActionLabel(action.name)} is ${action.running.state === 'needs' ? 'waiting for you' : 'running'}: open its session`
      : action.enabled
        ? action.followUp ? `${action.followUp.reason}: starts a follow-up session` : `Start ${stageActionLabel(action.name)}`
        : action.waitText ?? 'not available yet',
    run: () => pickStage(action),
  }));
  if (step === 'Archive') {
    const archive = detail.actions.find((action) => action.name === 'Archive');
    const ready = !!archive?.enabled && !archive.running;
    items.push({
      label: 'Quick archive',
      icon: '⚡',
      hint: ready ? 'CLI, no agent' : archive?.running ? 'working' : archive?.waitText ?? 'not available yet',
      disabled: !ready,
      title: ready ? 'Archive with the OpenSpec CLI right now (openspec archive --json -y), without an agent session' : `Quick archive waits: ${archive?.waitText ?? 'not available yet'}`,
      run: () => (quickArchive = true),
    });
  }
  return items;
}

async function setOverride(on: boolean): Promise<void> {
  if (!detail) return;
  try {
    await setReviewOverride(scopeId, detail.id, on);
    await watch.load();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

let artifact = $state<string | null>(null);
const tasksOpen = $derived(!!detail?.artifacts.some((item) => item.id === 'tasks' && item.present));
const applying = $derived(!!detail?.activity.some((item) => item.step === 'Apply'));

/** The step rail's row for the panel's head: its state class and the glyph in its circle. */
const railState = (state: GraphState) => (state === 'done' ? 'done' : state === 'todo' ? 'todo' : 'current');
const GLYPH: Record<GraphState, string> = { done: '✓', current: '•', stale: '↻', failed: '✕', needs: '?', todo: '' };

/** The uncommitted files of a repo, from the Checks report (it reads where the code last changed). */
function dirtyOf(lane: string): { count: number; files: string[] } | null {
  const place = checks?.code.find((item) => item.name === lane || item.name.endsWith(`/${lane}`) || lane.endsWith(`/${item.name}`));
  return place && place.dirty ? { count: place.dirty, files: place.dirtyFiles ?? [] } : null;
}
</script>

<div class="os-progress-col cg-col">
  {#if overviewError && !overview}
    <div class="os-banner err cg-pad" role="alert">{overviewError}</div>
  {:else if !overview}
    <p class="ws-faint small cg-pad"><Spinner size={11} /> Reading openspec/…</p>
  {:else if !change}
    <p class="ws-faint small cg-pad">No change yet. Ask the workspace orchestrator to create one, or use <strong>New change…</strong> in the workspace header above.</p>
  {:else if !detail || !graph}
    {#if watch.error}
      <div class="os-banner err cg-pad" role="alert">{watch.error}</div>
    {:else}
      <p class="ws-faint small cg-pad"><Spinner size={11} /> Reading the change…</p>
    {/if}
  {:else}
    <div class="os-progress-stack cg-pad">
      <div class="os-change-title" data-tip={detail.path}>{detail.title}{#if needs.get(detail.id)}<span class="os-needs-badge" data-tip="A session of this change waits for your answer">● needs you</span>{/if}</div>
      {#if overview.schema.error}<div class="os-banner warn small" role="status">{overview.schema.error}</div>{/if}
      {#if othersNeeding.length}
        <div class="os-needs-row" role="group" aria-label="Other changes that need you">
          {#each othersNeeding as other (other)}
            <button type="button" class="ws-tag warn ws-tag-button" aria-label={`${other} needs you`} data-tip={`Show ${other}: a session waits for you`} onclick={() => progressView.choose(scopeId, other)}>
              <span class="ws-ask-icon" aria-hidden="true">?</span>{other}
            </button>
          {/each}
        </div>
      {/if}
      {#if nextStep && !detail.archived}
        <div class="ws-next-row cg-next" role="group" aria-label="What to do next">
          {#if nextStep.stage || nextStep.runsChecks}
            <button type="button" class={`ws-next-btn os-next-btn ${startingNext ? 'is-running' : ''}`} disabled={startingNext} data-tip={nextStep.reason || undefined} onclick={() => void runNext()}>
              {#if startingNext}<span class="ws-spinner" aria-hidden="true"></span>{:else}<span aria-hidden="true">▶</span>{/if} Next: {nextStep.label}
            </button>
          {:else}
            <span class="cg-next-text">Next: {nextStep.label}</span>
          {/if}
          {#if nextStep.reason}<span class="cg-reason" data-tip={nextStep.reason}>{nextStep.reason}</span>{/if}
        </div>
      {/if}
      {#if detail.archived}<p class="ws-faint small os-archived-note"><span aria-hidden="true">✓</span> This change is archived</p>{/if}
      <FilesRow {scopeId} {detail} onOpen={(id) => (artifact = id)} />
      {#if !detail.archived}
        {#key `${scopeId}\n${detail.name}`}
          <ChangeRepos {scopeId} change={detail.name} featureEnv={detail.actions.find((action) => action.name === 'Feature env') ?? null} focus={{ part: 'head' }} />
        {/key}
      {/if}
    </div>

    <ChangeGraph {graph} selected={selectedId} onPick={pick} bind:anchor />
    {#if graph.empty}<p class="ws-faint small cg-pad">{graph.empty}</p>{/if}

    {#if zoom}
      {@const items = menuItems(zoom.step)}
      <!-- The step panel: a zoom on the picked item. Its head is the step rail's row; its pointer sits under the item. -->
      <section class="cg-zoom" aria-label={`${zoom.where}: ${zoom.label}`}>
        {#if anchor !== null}<span class="cg-caret" style:left={`${Math.max(6, anchor - 14)}px`} aria-hidden="true"></span>{/if}
        <ol class="ws-stepper ws-rail-steps os-steps cg-zoom-head">
          <li class={`ws-stage ws-rail-step os-stage ${railState(zoom.state)} ${zoom.running ? 'busy running' : zoom.state === 'needs' ? 'busy needs' : ''}`}>
            <span class="ws-stage-num" aria-hidden="true">
              {#if zoom.state === 'needs'}<span class="ws-ask-icon">?</span>{:else if zoom.running}<span class="ws-spinner"></span>{:else}{GLYPH[zoom.state]}{/if}
            </span>
            <span class="ws-rail-text">
              <strong class="ws-stage-name"><span class="cg-where" style:color={zoom.hue}>{zoom.where}</span> {zoom.label}</strong>
              <span class="ws-stage-sub">{STATE_WORD[zoom.state]}</span>
            </span>
            {#if selectedId === 'trunk:Propose' && questions.length > 0}
              <button type="button" class="ws-action-bubble ws-qa-bubble ws-stage-qa" aria-pressed={qaOpen}
                aria-label={`Clarify questions and answers (${questions.length})`} data-tip="Show the questions and answers recorded in Clarify"
                onclick={() => progressView.toggleQa(scopeId, detail.id)}><span aria-hidden="true">💬</span> {questions.length}</button>
            {/if}
            {#if items.length > 0}<StepMenu label={`Other actions of ${zoom.step}`} {items} />{/if}
          </li>
        </ol>
        <div class="cg-zoom-body">
          <p class="cg-text">{zoom.text}</p>
          {#if zoom.actions.length}
            <div class="ws-next-row cg-actions">
              {#each zoom.actions as action (action.label)}
                {#if action.primary}
                  <button type="button" class={`ws-next-btn os-next-btn ${busy === action.label ? 'is-running' : ''}`} disabled={!!busy} onclick={() => void run(action)}>
                    <span aria-hidden="true">▶</span> {action.label}
                  </button>
                {:else}
                  <Button size="sm" busy={busy === action.label} onclick={() => void run(action)}>{action.label}</Button>
                {/if}
              {/each}
            </div>
          {/if}

          {#if zoom.body === 'propose'}
            {#if questions.length === 0}<p class="ws-faint small">Clarify has recorded no questions for this change.</p>{/if}
          {:else if zoom.body === 'review'}
            {#if detail.reviewGate}
              <div class="ws-lock-row">
                <span class="ws-faint small"><span aria-hidden="true">🔒</span> Apply is locked: {detail.reviewGate}</span>
                <Button size="sm" title="Start Apply even though review.md does not pass (stored for this change)" onclick={() => void setOverride(true)}>Apply anyway</Button>
              </div>
            {:else if detail.reviewOverride}
              <div class="ws-lock-row">
                <Chip tone="warn" title="The review gate is open for this change">Apply anyway is on
                  <button type="button" class="os-link small" onclick={() => void setOverride(false)}>undo</button></Chip>
              </div>
            {/if}
          {:else if zoom.body === 'apply'}
            {#if detail.taskList && detail.taskList.total > 0}
              <TaskChecklist list={detail.taskList} active={applying} onOpen={tasksOpen ? () => (artifact = 'tasks') : null} />
            {/if}
            <ChecksStrip {scopeId} {detail} />
          {:else if zoom.body === 'commit'}
            {@const dirty = zoom.lane ? dirtyOf(zoom.lane) : null}
            {#if dirty}
              <ul class="cg-files" aria-label="Uncommitted files">
                {#each dirty.files as file (file)}<li>{file}</li>{/each}
                {#if dirty.count > dirty.files.length}<li class="ws-faint">and {dirty.count - dirty.files.length} more</li>{/if}
              </ul>
            {/if}
            {#if zoom.lane}
              {#key `${scopeId}\n${detail.name}\n${zoom.lane}`}
                <ChangeRepos {scopeId} change={detail.name} featureEnv={detail.actions.find((action) => action.name === 'Feature env') ?? null} focus={{ part: 'repo', repo: zoom.lane, show: 'head' }} />
              {/key}
            {/if}
          {:else if zoom.body === 'related'}
            {#key `${scopeId}\n${detail.name}`}<RelatedPrs {scopeId} change={detail.name} />{/key}
          {:else if zoom.body !== 'none'}
            {#key `${scopeId}\n${detail.name}\n${selectedId}`}
              <ChangeRepos {scopeId} change={detail.name} featureEnv={detail.actions.find((action) => action.name === 'Feature env') ?? null} focus={zoom.body.code} />
            {/key}
          {/if}
        </div>
      </section>
    {/if}
  {/if}
</div>

{#if detail}
  <QuickArchive {scopeId} {detail} bind:asking={quickArchive} />
{/if}
{#if artifact && detail}
  <ArtifactOverlay {scopeId} {detail} {artifact} onClose={() => (artifact = null)} onReload={() => watch.load()} />
{/if}

<style>
  .cg-col { display: grid; gap: 8px; padding-top: 2px; font-size: 0.75rem; }
  .cg-pad { padding: 0 8px; }
  .cg-next { flex-wrap: nowrap; min-width: 0; }
  .cg-next-text { flex: none; font-weight: 600; color: var(--text); }
  .cg-reason { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.6875rem; color: var(--faint); }
  /* The step panel: the progress column's own parts in a frame whose amber top edge and pointer tie it to the picked item. */
  .cg-zoom { position: relative; display: grid; margin: 0 8px 8px; border: 1px solid var(--border); border-top: 2px solid var(--primary); background: var(--surface-panel); }
  .cg-caret { position: absolute; top: -8px; width: 0; height: 0; border-left: 6px solid transparent; border-right: 6px solid transparent; border-bottom: 6px solid var(--primary); }
  .cg-zoom-head { margin: 0; padding: 2px 4px 0; }
  .cg-zoom-head :global(.ws-stage) { border-bottom: 0; }
  .cg-where { font-weight: 600; margin-right: 4px; }
  .cg-zoom-body { display: grid; gap: 6px; min-width: 0; padding: 0 10px 10px; }
  .cg-text { margin: 0; font-size: 0.6875rem; line-height: 1.45; color: var(--muted); overflow-wrap: anywhere; }
  .cg-actions { gap: 6px; }
  .cg-files { margin: 0; padding: 0 0 0 14px; font-size: 0.6875rem; color: var(--muted); overflow-wrap: anywhere; }
</style>
