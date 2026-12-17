<script lang="ts">
import type { ChangeNextSteps, ChangeReport, ChangeRepos as ChangeReposData, ChecksReport, LocalEnvStatus, OpenSpecOverview, OpenSpecStep, RelatedPrs as RelatedPrsData } from '@howlness/protocol';
import { api } from '../api';
import Spinner from '../components/Spinner.svelte';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import Tab from '../ui/Tab.svelte';
import ArtifactOverlay from './ArtifactOverlay.svelte';
import ChangeGraph from './ChangeGraph.svelte';
import ChangeGraphCards from './ChangeGraphCards.svelte';
import ChangeRepos from './ChangeRepos.svelte';
import ChecksStrip from './ChecksStrip.svelte';
import FilesRow from './FilesRow.svelte';
import QuickArchive from './QuickArchive.svelte';
import RelatedPrs from './RelatedPrs.svelte';
import TaskChecklist from './TaskChecklist.svelte';
import {
  changeGraph, engineNext, focusNode, graphNext, laneHue, laneOf, linkId, menuStepOf, nodeById, repoId, STATE_WORD, stepPanelActions, TRACK_ID, TRUNK_HUE,
  type GraphAction, type GraphLane, type GraphState, type PanelAction,
} from './changeGraph';
import { changeOf } from './changeOf';
import { pickedChange } from './changePick';
import { clarifyQuestions } from './clarifyQuestions';
import type { CodeFocus } from './codeFocus';
import { fetchEnv } from './envApi';
import { GRAPH_CODE_DESIGNS, graphCodeDesignKey, graphCodeDesignOf, type GraphCodeDesign } from './graphCodeDesign';
import { lastSeen, remember } from './lastSeen';
import { needsByChange } from './needs';
import {
  ChangeWatch, checkNames, fetchChecks, fetchOverview, fetchRelatedPrs, fetchRepos, onOpenSpecChanged, openStageDraft, setReviewOverride, startChecks, startNext,
} from './openspec.svelte';
import { progressView } from './progress.svelte';
import { codeRepoName, repoBaseName, shortRepoNames } from './repoGroups';
import './openspec.css';

/**
 * The Change graph tab of the side panel: a change drawn as a git graph (one branch per code repo, the same steps on
 * every branch), meant to take over from OpenSpec progress with everything it does. On top are the change's title, the
 * changes that wait for you, Next with its reason written out, the OpenSpec artifacts, and a switch between the three
 * ways to fold the Code rows into the drawing: inline Lanes (each repo's Code row on its branch), an Inspector (a
 * compact graph over one panel holding the picked step and its repo's Code row), and branch Cards (each repo's Code
 * row and steps together). All three share the Code toolbar (environment switch, adding and preparing repos, Start
 * all, setup, suggestions); a repo's row still carries its branch's colour. Hovering an item says how it stands,
 * picking it opens the step panel under the graph, a zoom on that one item built from OpenSpec progress's own parts
 * (the step rail's row, the task bar, the Checks, a repo's line, its services and links, its pull request line,
 * Related PRs), so they look and work the same. The panel lists its actions inline — the picked item's own, the other
 * stage actions of its step and Quick archive — with the whole reason beside one that cannot run yet; it has no ⋯ menu.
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
const featureEnv = $derived(detail?.actions.find((action) => action.name === 'Feature env') ?? null);

// ---- The three ways to fold the Code rows into the drawing. ----
let design = $state<GraphCodeDesign>('lanes');
let designScope = $state<string | null>(null);
let codeMode = $state<'local' | 'feature'>('local');
$effect(() => {
  const id = scopeId;
  if (id === designScope) return;
  designScope = id;
  design = graphCodeDesignOf(localStorage.getItem(graphCodeDesignKey(id)));
});
const designOption = $derived(GRAPH_CODE_DESIGNS.find((option) => option.id === design) ?? GRAPH_CODE_DESIGNS[0]!);
function pickDesign(next: GraphCodeDesign): void {
  design = next;
  anchor = null;
  localStorage.setItem(graphCodeDesignKey(scopeId), next);
}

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

/** Repos by the names the Code rows use (the shared hyphen prefix dropped); the graph lanes keep the full name inside. */
const shortNames = $derived(shortRepoNames(repos?.repos ?? []));
function repoLabel(name: string): string {
  const target = repos?.repos.find((item) => item.name === name) ?? null;
  return target ? codeRepoName(target, shortNames) : repoBaseName(name);
}
/** Each branch's colour, the same one its repo row carries in the Code list. */
const laneHues = $derived(new Map((graph?.lanes ?? []).map((lane, index) => [lane.name, laneHue(index)])));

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
      where: lane ? repoLabel(lane.name) : 'Change', hue: lane ? laneHue(lane.index) : TRUNK_HUE, label: node.label, state: node.state, running: node.running,
      text: node.detail, actions: node.actions, step: menuStepOf(id), body, lane: lane?.name ?? null,
    };
  }
  const laneIndex = graph.lanes.findIndex((lane) => repoId(lane.name) === id);
  if (laneIndex >= 0) {
    const lane = graph.lanes[laneIndex]!;
    const current = lane.nodes.find((item) => item.state !== 'done' && item.state !== 'todo') ?? null;
    const ahead = lane.nodes.find((item) => item.state === 'todo') ?? null;
    return {
      where: repoLabel(lane.name), hue: laneHue(laneIndex), label: 'Repo', state: current?.state ?? (ahead ? 'current' : 'done'), running: false,
      text: current ? `Now at ${current.label}: ${current.detail}` : ahead ? `Next on this branch: ${ahead.label}. ${ahead.detail}` : 'Every step of this branch is done.',
      actions: [], step: null,
      body: { code: { part: 'repo', repo: lane.name, show: 'all' } }, lane: lane.name,
    };
  }
  for (const [index, lane] of graph.lanes.entries()) {
    for (const [to, ids] of Object.entries(lane.linkIds)) {
      if (linkId(lane.name, to) !== id) continue;
      return {
        where: `${repoLabel(lane.name)} → ${repoLabel(to)}`, hue: laneHue(index), label: 'Link', state: 'done', running: false,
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
$effect(() => {
  if (design === 'cards') anchor = null;
});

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

/** The Quick archive confirmation, asked from the Archive step panel and shown right under its actions. */
let quickArchive = $state(false);
// The question belongs to the panel it was asked in: another change or another picked item starts closed.
$effect(() => {
  void detailId;
  void selectedId;
  quickArchive = false;
});

/** Runs an action of the step panel; Quick archive asks its question in place instead of running at once. */
function act(entry: PanelAction): void {
  if (entry.disabled) return;
  if (entry.action.kind === 'quickArchive') {
    quickArchive = true;
    return;
  }
  void run(entry.action);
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

<!-- The repo's real Code row, with its controls, used as the header of its branch lane or card. -->
{#snippet laneCode({ lane }: { lane: GraphLane })}
  {#if !detail!.archived}
    <ChangeRepos {scopeId} change={detail!.name} {featureEnv} hues={laneHues}
      focus={{ part: 'repo', repo: lane.name, show: 'head' }} onPick={() => pick(repoId(lane.name))}
      picked={selectedId === repoId(lane.name)} bind:mode={codeMode} />
  {/if}
{/snippet}

<!-- A branch card carries the whole Code row of its repo: checkout state, controls, services and PR. -->
{#snippet cardCode({ lane }: { lane: GraphLane })}
  {#if !detail!.archived}
    <ChangeRepos {scopeId} change={detail!.name} {featureEnv} hues={laneHues}
      focus={{ part: 'repo', repo: lane.name, show: 'all' }} onPick={() => pick(repoId(lane.name))}
      picked={selectedId === repoId(lane.name)} bind:mode={codeMode} />
  {/if}
{/snippet}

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
    <div class="cg-top">
      <div class="cg-title">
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
        {#if detail.archived}<p class="ws-faint small os-archived-note"><span aria-hidden="true">✓</span> This change is archived</p>{/if}
      </div>

      {#if nextStep && !detail.archived}
        <div class="cg-next" role="group" aria-label="What to do next">
          {#if nextStep.stage || nextStep.runsChecks}
            <button type="button" class={`ws-next-btn os-next-btn ${startingNext ? 'is-running' : ''}`} disabled={startingNext} onclick={() => void runNext()}>
              {#if startingNext}<span class="ws-spinner" aria-hidden="true"></span>{:else}<span aria-hidden="true">▶</span>{/if} Next: {nextStep.label}
            </button>
          {:else}
            <span class="cg-next-text">Next: {nextStep.label}</span>
          {/if}
          {#if nextStep.reason}<span class="cg-next-reason">{nextStep.reason}</span>{/if}
        </div>
      {/if}

      <FilesRow {scopeId} {detail} onOpen={(id) => (artifact = id)} />
    </div>

    <div class="cg-designs" role="group" aria-label="Graph code design">
      <span class="cg-designs-label">Design</span>
      {#each GRAPH_CODE_DESIGNS as option (option.id)}
        <Tab variant="sub" selected={design === option.id} aria-pressed={design === option.id} aria-label={`Design ${option.index}: ${option.label}`}
          onclick={() => pickDesign(option.id)}>
          <span class="cg-design-num" aria-hidden="true">{option.index}</span>{option.label}
        </Tab>
      {/each}
      <span class="cg-design-note">{designOption.summary}</span>
    </div>

    <div class="cg-merged" data-design={design}>
      {#if !detail.archived}
        <div class="cg-codebar">
          {#key `${scopeId}\n${detail.name}`}
            <ChangeRepos {scopeId} change={detail.name} {featureEnv} hues={laneHues} embedded bind:mode={codeMode} />
          {/key}
        </div>
      {/if}

      {#if design === 'cards'}
        <div class="cg-cards">
          <ChangeGraphCards {graph} selected={selectedId} onPick={pick} labelOf={repoLabel} code={cardCode} />
          {#if graph.empty}<p class="ws-faint small cg-pad">{graph.empty}</p>{/if}
        </div>
      {:else}
        <!-- In the inline-lanes design every lane's heading is its repo's own Code row; in the inspector it stays a
             compact map and the picked lane's Code row joins the inspector below. -->
        <div class="cg-graph">
          <ChangeGraph {graph} selected={selectedId} onPick={pick} labelOf={repoLabel} bind:anchor
            laneHead={design === 'lanes' && !detail.archived ? laneCode : null} />
          {#if graph.empty}<p class="ws-faint small cg-pad">{graph.empty}</p>{/if}
        </div>
      {/if}

    {#if zoom}
      {@const items = stepPanelActions(detail, zoom.step, zoom.actions, nextStep?.stage ?? null, checkNames.names(scopeId, detail.id))}
      {@const ready = items.filter((entry) => !entry.disabled)}
      {@const waiting = items.filter((entry) => entry.disabled)}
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
          </li>
        </ol>
        <div class="cg-zoom-body">
          <p class="cg-text">{zoom.text}</p>
          {#if ready.length}
            <div class="cg-actions">
              {#each ready as entry (entry.key)}
                {#if entry.primary}
                  <button type="button" class={`ws-next-btn os-next-btn ${busy === entry.label ? 'is-running' : ''}`} disabled={!!busy}
                    data-tip={entry.tip ?? undefined} onclick={() => act(entry)}>
                    {#if busy === entry.label}<Spinner size={11} />{:else}<span aria-hidden="true">▶</span>{/if} {entry.label}
                  </button>
                {:else}
                  <Button size="sm" busy={busy === entry.label} title={entry.tip ?? undefined} onclick={() => act(entry)}>{entry.label}</Button>
                {/if}
              {/each}
            </div>
          {/if}
          {#if waiting.length}
            <ul class="cg-waiting" aria-label="Not available yet">
              {#each waiting as entry (entry.key)}
                <li class="cg-wait-row">
                  <Button size="sm" disabled title={entry.tip ?? entry.reason ?? undefined}>{entry.label}</Button>
                  {#if entry.reason}<span class="cg-wait-why">{entry.reason}</span>{/if}
                </li>
              {/each}
            </ul>
          {/if}
          {#if zoom.step === 'Archive'}<QuickArchive {scopeId} {detail} bind:asking={quickArchive} />{/if}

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
            {#if zoom.lane && design !== 'inspector'}
              {#key `${scopeId}\n${detail.name}\n${zoom.lane}`}
                <ChangeRepos {scopeId} change={detail.name} {featureEnv} focus={{ part: 'repo', repo: zoom.lane, show: 'head' }} hues={laneHues} bind:mode={codeMode} />
              {/key}
            {/if}
          {:else if zoom.body === 'related'}
            {#key `${scopeId}\n${detail.name}`}<RelatedPrs {scopeId} change={detail.name} />{/key}
          {:else if zoom.body !== 'none' && design !== 'inspector'}
            {#key `${scopeId}\n${detail.name}\n${selectedId}`}
              <ChangeRepos {scopeId} change={detail.name} {featureEnv} focus={zoom.body.code} hues={laneHues} bind:mode={codeMode} />
            {/key}
          {/if}

          {#if design === 'inspector' && zoom.lane}
            <div class="cg-inspector-code">
              <div class="cg-inspector-head">
                <span class="cg-inspector-title">Code</span>
              </div>
              {#key `${scopeId}\n${detail.name}\n${zoom.lane}`}
                <ChangeRepos {scopeId} change={detail.name} {featureEnv} focus={{ part: 'repo', repo: zoom.lane, show: 'all' }} hues={laneHues} bind:mode={codeMode} />
              {/key}
            </div>
          {/if}
        </div>
      </section>
    {/if}
    </div>
  {/if}
</div>

{#if artifact && detail}
  <ArtifactOverlay {scopeId} {detail} {artifact} onClose={() => (artifact = null)} onReload={() => watch.load()} />
{/if}

<style>
  .cg-col { display: grid; gap: 8px; padding-top: 2px; font-size: 0.75rem; }
  .cg-pad { padding: 0 10px; }
  /* The top of the tab (title, Next, artifacts) shares one inset and one rhythm. */
  .cg-top { display: grid; gap: 8px; min-width: 0; padding: 4px 10px 0; }
  .cg-designs { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 4px; min-width: 0; padding: 0 10px; }
  .cg-designs-label { margin-right: 2px; font-size: 0.625rem; font-weight: 600; letter-spacing: 0.03em; text-transform: uppercase; color: var(--faint); }
  .cg-designs :global(.subtab) { display: inline-flex; align-items: center; gap: 4px; margin: 0; padding: 2px 6px; border: 1px solid transparent; font-size: 0.6875rem; font-weight: 500; line-height: 16px; color: var(--muted); }
  .cg-designs :global(.subtab:hover) { color: var(--text); background: color-mix(in srgb, var(--text-bright) 5%, transparent); border-color: transparent; border-bottom-color: var(--border-strong); }
  .cg-designs :global(.subtab.active) { font-weight: 600; color: var(--text-bright); background: color-mix(in srgb, var(--primary) 24%, transparent); border-color: var(--border-strong); border-bottom-color: var(--primary); }
  .cg-design-num { font: 0.625rem var(--mono); opacity: 0.65; }
  .cg-design-note { flex-basis: 100%; font-size: 0.6875rem; line-height: 1.35; color: var(--faint); }
  /* Both the Code controls and the drawing live in one surface: a single rule separates them from the change head. */
  .cg-merged { display: grid; gap: 6px; min-width: 0; padding-top: 4px; border-top: 1px solid var(--border); }
  .cg-codebar { min-width: 0; padding: 0 10px; }
  .cg-graph { min-width: 0; padding-top: 0; border-top: 0; }
  .cg-cards { min-width: 0; }
  /* In the inspector design the picked step and its repo's Code row share one frame. */
  .cg-inspector-code { display: grid; gap: 4px; min-width: 0; margin-top: 2px; padding-top: 6px; border-top: 1px solid var(--border); }
  .cg-inspector-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .cg-inspector-title { font-size: 0.625rem; font-weight: 600; letter-spacing: 0.03em; text-transform: uppercase; color: var(--faint); }
  .cg-title { display: grid; gap: 4px; min-width: 0; }
  .cg-next { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
  .cg-next-text { flex: none; font-weight: 600; color: var(--text); }
  /* The whole sentence, wrapped when the panel is narrow: it says why Next is the one it is. */
  .cg-next-reason { flex: 1 1 120px; min-width: 0; font-size: 0.6875rem; line-height: 1.4; color: var(--faint); overflow-wrap: anywhere; }
  /* The step panel: the progress column's own parts in a frame whose amber top edge and pointer tie it to the picked item. */
  .cg-zoom { position: relative; display: grid; margin: 0 10px 10px; border: 1px solid var(--border); border-top: 2px solid var(--primary); background: var(--surface-panel); }
  .cg-caret { position: absolute; top: -8px; width: 0; height: 0; border-left: 6px solid transparent; border-right: 6px solid transparent; border-bottom: 6px solid var(--primary); }
  .cg-zoom-head { margin: 0; padding: 2px 4px 0; }
  .cg-zoom-head :global(.ws-stage) { border-bottom: 0; }
  .cg-where { font-weight: 600; margin-right: 4px; }
  .cg-zoom-body { display: grid; gap: 6px; min-width: 0; padding: 0 10px 10px; }
  .cg-text { margin: 0; font-size: 0.6875rem; line-height: 1.45; color: var(--muted); overflow-wrap: anywhere; }
  .cg-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  /* What the step offers but cannot run yet: the action stays visible and the sentence beside it says why. */
  .cg-waiting { list-style: none; display: grid; gap: 4px; min-width: 0; margin: 0; padding: 0; }
  .cg-wait-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
  .cg-wait-why { flex: 1 1 120px; min-width: 0; font-size: 0.6875rem; line-height: 1.4; color: var(--faint); overflow-wrap: anywhere; }
  .cg-files { margin: 0; padding: 0 0 0 14px; font-size: 0.6875rem; color: var(--muted); overflow-wrap: anywhere; }
</style>
