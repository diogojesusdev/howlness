<script lang="ts">
import { keepFresh } from './refresh.svelte';
import Icon from '../components/Icon.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import type { ValidationReport, ChangeDetail, ChangeNextSteps, ChangeReport, ChangeRepos as ChangeReposData, ChecksReport, LocalEnvStatus, OpenSpecOverview, OpenSpecStep, RelatedPrs as RelatedPrsData } from '@howlness/protocol';
import { api } from '../api';
import Spinner from '../components/Spinner.svelte';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import MenuButton from '../ui/MenuButton.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import ArtifactOverlay from './ArtifactOverlay.svelte';
import ChangeGraph from './ChangeGraph.svelte';
import ChangeRepos from './ChangeRepos.svelte';
import ChecksStrip from './ChecksStrip.svelte';
import K8sRunbookGate from './K8sRunbookGate.svelte';
import FilesRow from './FilesRow.svelte';
import QuickArchive from './QuickArchive.svelte';
import RelatedPrs from './RelatedPrs.svelte';
import TaskChecklist from './TaskChecklist.svelte';
import {
  changeGraph, engineNext, graphLaneHue, graphNextChoices, LINK_ENV_LABEL, LINK_ENV_ORDER, linkStateWord, panelDetailText,
  togglePick, laneOf, menuStagesOf, menuStepOf, nodeById, repoId, SPECS_LANE, SPECS_LANE_LABEL, stateWord, STATE_WORD, stepPanelActions, TRACK_ID, TRUNK_HUE,
  type GraphAction, type GraphLane, type GraphNext, type GraphState, type PanelAction, type PanelBodyKind,
} from './changeGraph';
import { changeCiInFlux, CI_FAST_POLL_MS, CI_SETTLED_POLL_MS, shouldRefreshOnReturn } from './ciPoll';
import { changeLinks } from './changeLinks';
import { changeView } from './changePick';
import { boardRow } from './board';
import { canStart, changeNow } from './changeNow';
import { clarifyQuestions } from './clarifyQuestions';
import type { CodeFocus } from './codeFocus';
import { fetchEnv, envSession } from './envApi';
import { KUBERNETES_MCP, draftRepoRunbook, type RunbookGate } from './codeState.svelte';
import { linkDotId, linkDotOf, linkMissingAction, linkMissingOf, linkMissingText, linkPairInput, linkPairLabel, linkStageOff, type LinkDot, type LinkDotRef } from './linkFlow';
import { lastSeen, remember } from './lastSeen';
import { needsByChange } from './needs';
import { stageLine } from './stageLines';
import { validityOf, type Validity } from './validity';
import {
  ChangeWatch, checkNames, fetchChecks, fetchOverview, fetchRelatedPrs, fetchRepos, onOpenSpecChanged, openChangeMaster, openStageDraft, setReviewOverride, startChecks, startNext,
} from './openspec.svelte';
import { progressView } from './progress.svelte';
import { codeRepoName, groupEnv, repoBaseName, shortEnvName, shortRepoNames } from './repoGroups';
import './openspec.css';

/**
 * The OpenSpec Overview tab of the side panel: a change drawn as a git graph (one branch per code repo, the same steps on
 * every branch), meant to take over from OpenSpec progress with everything it does. On top are the change's title, the
 * OpenSpec artifacts, and up to four ranked Next suggestions in short buttons; their reasons and warnings unfold in
 * place from one compact "Why?" trigger. Each repo's own Code row is the heading of its branch, with its Local env and
 * K8s env rows under it (both at once, each with its runbook and the local start/stop popovers): name, state, actions,
 * environments, branch and the eight steps sit together in one softly tinted lane band. The graph has no environment
 * switch and no Start all in its header; adding a repo or folder, picking suggested repos and preparing missing
 * worktrees sit under the drawing instead. Hovering an item says how it stands, picking it opens the step panel under
 * the graph, a
 * zoom on that one item built from OpenSpec progress's own parts (the step rail's row, the task bar, the Checks, a
 * repo's line, its services and links, its pull request line, Related PRs), so they look and work the same. The panel
 * lists its actions inline — the picked item's own, the other stage actions of its step and Quick archive — with the
 * whole reason beside one that cannot run yet; it has no ⋯ menu.
 *
 * It picks the change the way OpenSpec progress does (the active session's change, else the last pick, else the newest)
 * and tells the scope the same, so it works with the progress column hidden (it is the side panel's only OpenSpec tab
 * now). The facts that cost a read of GitHub or the cluster are read only while the tab is on screen; the last ones
 * read stay drawn meanwhile.
 */
let { scopeId, visible }: { scopeId: string; visible: boolean } = $props();

// ---- Which change: the choice OpenSpec progress made (ChangeProgressColumn), now made here. ----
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
  const name = session?.scopeId === scopeId ? store.sessionIndex.change(session) : null;
  const key = name ? `${session!.id}|${name}` : '';
  if (key === followed) return;
  followed = key;
  if (name) progressView.choose(scopeId, name, false);
});

const view = $derived(changeView(progressView.pick(scopeId), overview?.changes ?? null, overview?.archived ?? []));
const change = $derived(view.id);

// The scope header and the Retro tab follow the change on screen.
$effect(() => {
  const summary = overview?.changes.find((item) => item.id === change) ?? overview?.archived.find((item) => item.id === change) ?? null;
  // The scope header and the Retro tab read this: the Overview sets it from its own choice now that the progress
  // column is hidden.
  progressView.current = summary ? { scopeId, change: summary } : null;
});

const watch = new ChangeWatch();
$effect(() => {
  const id = change;
  if (!id) return;
  return watch.attach(scopeId, id);
});
const detail = $derived(watch.detail && watch.detail.id === change ? watch.detail : null);
/** `openspec validate` for the open change, run again when its files changed: a badge beside its status line. */
let validity = $state<Validity | null>(null);
let validityFor = '';
const validityKey = $derived(detail && !detail.archived && detail.artifacts.some((item) => item.id === 'specs' && item.present) ? `${scopeId}\n${detail.name}\n${detail.modifiedAt ?? ''}` : null);
$effect(() => {
  const key = validityKey;
  const [scope, name] = key?.split('\n') ?? [];
  if (validityFor !== `${scope}\n${name}`) {
    validity = null;
    validityFor = `${scope}\n${name}`;
  }
  if (!key) return;
  let live = true;
  // An agent writes its files one after another: one check when it pauses, not one per file.
  const timer = setTimeout(() => {
    api.post<ValidationReport>(`/api/scopes/${encodeURIComponent(scope!)}/openspec/validate`, { change: name })
      .then((report) => { if (live) validity = validityOf(report); }, () => undefined);
  }, 1500);
  return () => { live = false; clearTimeout(timer); };
});
const featureEnv = $derived(detail?.actions.find((action) => action.name === 'K8s env') ?? null);
/** The stages this change can run: an off stage is not among them (the link popover says so before Start). */
const stageNames = $derived(detail?.actions.map((action) => action.name) ?? []);

let codeMode = $state<'local' | 'feature'>('local');



/** Sessions per change that wait for the user (a question or an approval). */
const needs = $derived(needsByChange(store.sessionIndex.all, scopeId, store.sessionIndex, store.sessionId));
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
/** GitHub and the checks answered once for this change (or could not): only then is the next step the right one. */
let factsRead = $state(false);
/** What is drawn is the last read of this change and the new one is still out. */
let updating = $state(false);

const cacheKey = (kind: string, id: string, name: string) => `graph-${kind}\n${id}\n${name}`;

$effect(() => {
  const id = scopeId;
  const name = change;
  if (!name) return;
  // Never blank on a change switch or a remount: the last reads of this change stay drawn until new ones land.
  repos = lastSeen<ChangeReposData>(cacheKey('repos', id, name));
  // Into plain values first: reading back the state this effect sets would run it again, forever.
  const [knownReport, knownNext] = [lastSeen<ChangeReport>(cacheKey('report', id, name)), lastSeen<ChangeNextSteps>(cacheKey('next', id, name))];
  report = knownReport;
  next = knownNext;
  env = lastSeen<LocalEnvStatus>(cacheKey('env', id, name));
  checks = lastSeen<ChecksReport>(cacheKey('checks', id, name));
  related = lastSeen<RelatedPrsData>(cacheKey('related', id, name));
  factsRead = !!knownNext && !!knownReport;
});

// The panel's own facts (repos, next steps, env, checks, report, related PRs) load once the change's detail is in.
// The graph draws from the detail alone, and these six reads spawn git and the checks CLI: firing them the moment a
// change is picked (before the detail answered) starved it, and "Reading the change…" sat there for a second or two
// instead of the fraction of a second the detail takes on its own.
//
// A read is 'full' (everything), 'local' (what git and the files answer, no GitHub) or 'ci' (only what follows a pull
// request's CI: the repos, the report and the next steps, so a poll every few seconds stays cheap).
type GraphRead = 'full' | 'local' | 'ci';
let reload: ((mode: GraphRead) => Promise<unknown>) | null = null;
let lastGitHubAt = 0;
let ciRead: Promise<unknown> | null = null;
$effect(() => {
  const id = scopeId;
  const name = detail?.id;
  if (!name || !visible) return;
  // An archived change has no Next to rank and no report to read: those two routes only know the open changes, and
  // the graph for an archived change is the drawing and its files alone. Skip them rather than asking and logging 404s.
  const archived = !!overview?.archived.some((item) => item.id === name);
  let alive = true;
  const base = `/api/scopes/${encodeURIComponent(id)}/openspec/changes/${encodeURIComponent(name)}`;
  const readRepos = () => fetchRepos(id, name).then((value) => { if (alive) repos = remember(cacheKey('repos', id, name), value); });
  const readNext = () => api.get<ChangeNextSteps>(`${base}/next-steps`).then((value) => { if (alive) next = remember(cacheKey('next', id, name), value); });
  const readReport = () => api.get<ChangeReport>(`${base}/report`).then((value) => { if (alive) report = remember(cacheKey('report', id, name), value); });
  // The ranked Next steps reuse the report the engine read last: asked after it, they see the CI result it just found.
  const readReportThenNext = () => readReport().then(readNext, readNext);
  const load = (mode: GraphRead) => {
    if (mode !== 'local') lastGitHubAt = Date.now();
    if (mode === 'ci') {
      // A slow GitHub must not stack reads up: the next tick finds this one still running and waits.
      if (ciRead) return ciRead;
      const read: Promise<unknown> = Promise.allSettled([readRepos(), ...(archived ? [] : [readReportThenNext()])]).finally(() => { if (ciRead === read) ciRead = null; });
      ciRead = read;
      return read;
    }
    return Promise.allSettled([
      readRepos(),
      ...(archived ? [] : [readNext()]),
      fetchEnv(id, name).then((value) => { if (alive) env = remember(cacheKey('env', id, name), value); }),
      fetchChecks(id, name).then((value) => { if (alive) checks = remember(cacheKey('checks', id, name), value); }),
      ...(mode === 'full' && !archived ? [
        readReportThenNext(),
        fetchRelatedPrs(id, name).then((value) => { if (alive) related = remember(cacheKey('related', id, name), value); }),
      ] : []),
    ]);
  };
  reload = load;
  updating = true;
  void load('full').then(() => { if (alive) { factsRead = true; updating = false; } });
  // A file or a session of this change moved: the local facts are cheap, GitHub waits for its own tick.
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === name) void load('local'); }, 500);
  return () => {
    alive = false;
    reload = null;
    ciRead = null;
    stop();
  };
});

// How often GitHub is asked: often while a shown pull request's CI is running or failing (its result changes within
// minutes), rarely once everything is settled. Only while the tab is on screen and the window is visible, and at once
// when the window comes back: a result that turned while it was away is read before the user looks.
const ciInFlux = $derived(changeCiInFlux(repos));
$effect(() => {
  if (!detail?.id || !visible) return;
  const fast = ciInFlux;
  const rest = keepFresh(fast ? CI_FAST_POLL_MS : CI_SETTLED_POLL_MS, async () => { await reload?.(fast ? 'ci' : 'full'); });
  const back = () => { if (!document.hidden && shouldRefreshOnReturn(lastGitHubAt, Date.now())) void reload?.('full'); };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);
  return () => {
    rest();
    document.removeEventListener('visibilitychange', back);
    window.removeEventListener('focus', back);
  };
});

/** The question of the session on screen is not repeated on its step: there the step just runs. */
function quietHere(of: ChangeDetail, openId: string | null): ChangeDetail {
  if (!openId || !of.actions.some((action) => action.running?.sessionId === openId && action.running.state === 'needs')) return of;
  return { ...of, actions: of.actions.map((action) => (action.running?.sessionId === openId ? { ...action, running: { ...action.running, state: 'running' as const } } : action)) };
}
const graph = $derived(detail ? changeGraph({ detail: quietHere(detail, store.sessionId), repos, report, next, env, checks, related }) : null);
/** The header's icon link: the change's Jira issue, when it has one. The specs pull request is the graph's specs lane. */
const headerLinks = $derived(changeLinks({ change: detail?.name ?? change ?? '', jiraBase: store.app?.settings.jiraBaseUrl ?? null }));
const nextChoices = $derived.by(() => {
  if (!detail) return [];
  const choices = graphNextChoices(next, detail);
  if (choices.length) return choices;
  const fallback = engineNext(detail);
  return fallback ? [fallback] : [];
});
const nextStep = $derived(nextChoices[0] ?? null);
/** The one line under the title and the one button, in the order `changeNow` keeps. */
const now = $derived.by(() => {
  const summary = overview?.changes.find((item) => item.id === change) ?? null;
  const row = summary ? boardRow(summary, detail, store.sessionIndex.all.filter((session) => session.scopeId === scopeId && store.sessionIndex.change(session) === summary.id)) : null;
  return changeNow({ row, steps: nextChoices, settled: factsRead, report, archived: !!detail?.archived, openId: store.sessionId });
});
/** What the main button's stage does, in plain words. */
const leadLine = $derived(now.button?.kind === 'step' ? stageLine(now.button.step.stage ?? now.button.step.label) : null);
const nextHasWarning = $derived(!!next?.invalidations.some((item) => item.state !== 'fresh'));
let nextWhyOpen = $state(false);
$effect(() => {
  void detailId;
  nextWhyOpen = false;
});

/** Repos by the names the Code rows use (the shared hyphen prefix dropped); the graph lanes keep the full name inside. */
const shortNames = $derived(shortRepoNames(repos?.repos ?? []));
function repoLabel(name: string): string {
  if (name === SPECS_LANE) return SPECS_LANE_LABEL;
  const target = repos?.repos.find((item) => item.name === name) ?? null;
  return target ? codeRepoName(target, shortNames) : repoBaseName(name);
}
/** Each branch's colour, the same one its repo row carries in the Code list. */
const laneHues = $derived(new Map((graph?.lanes ?? []).map((lane, index) => [lane.name, graphLaneHue(graph!, index)])));

// ---- Linking two services from the graph: drag a Link half onto another lane's half, then confirm in the popover at the half. ----
/** The pair whose confirm (or draft-runbook) popover is open. */
let linkConfirm = $state<{ from: LinkDotRef; to: LinkDotRef } | null>(null);
/** The pair being started (or just started): its preview line shows it is working until the link lands or its session ends. */
let linkRunning = $state<{ from: LinkDot; to: LinkDot; sessionId: string } | null>(null);
let pairing = $state(false);
/** The K8s draft asked from the link popover stopped at its setup gate (stage off or Kubernetes MCP not ready). */
let runbookGate = $state<RunbookGate | null>(null);
/** The missing-service Link half whose runbook draft is being prepared (its popover button shows the spinner). */
let draftingMissing = $state<string | null>(null);

/** Each lane's Link half of an environment that has a service to link, with the short name the confirm popover shows. */
const linkDots = $derived.by((): LinkDot[] => {
  if (!env) return [];
  const groups = groupEnv(repos?.repos ?? [], env.services, []);
  const dots: LinkDot[] = [];
  for (const lane of graph?.lanes ?? []) {
    const group = groups.byRepo.get(lane.name);
    if (!group) continue;
    for (const key of LINK_ENV_ORDER) {
      const service = group.services.find((item) => !!item.remote === (key === 'k8s'));
      if (service) dots.push({ lane: lane.name, env: key, service: service.name, label: shortEnvName(service.name, shortNames) });
    }
  }
  return dots;
});
const dotOf = (ref: LinkDotRef | null): LinkDot | null => (ref ? linkDots.find((dot) => linkDotId(dot) === linkDotId(ref)) ?? null : null);
const linkLine = $derived(linkConfirm ? { from: linkConfirm.from, to: linkConfirm.to } : linkRunning ? { from: linkRunning.from, to: linkRunning.to } : null);

// The popover and the running pair belong to the change they were made for.
$effect(() => {
  void detailId;
  linkConfirm = null;
  linkRunning = null;
  runbookGate = null;
  draftingMissing = null;
});
// Once the link it started lands (the real line of the graph), or the pair session it opened is no longer running, the
// working preview has done its job.
$effect(() => {
  const running = linkRunning;
  if (!running) return;
  if (env?.links.some((link) => !link.auto && link.from === running.from.service && link.to === running.to.service && link.status === 'linked')) {
    linkRunning = null;
    return;
  }
  const session = (store.app?.sessions ?? []).find((item) => item.id === running.sessionId);
  if (session && session.state !== 'running' && session.state !== 'needs') linkRunning = null;
});

/** Opens the popover for the pair a drag was dropped on: Start when both halves have a service, else the runbook draft. */
function confirmLink(from: LinkDotRef, to: LinkDotRef): void {
  if (from.env !== to.env || from.lane === to.lane) return;
  linkConfirm = { from, to };
}
function cancelLink(): void {
  linkConfirm = null;
}
/** The popover asks to be focused when it opens, so Esc and Enter work at once and Tab walks its controls. */
function focusPop(node: HTMLElement): void {
  node.focus();
}
function windowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !linkConfirm) return;
  event.preventDefault();
  cancelLink();
}
/** A click anywhere but the confirm popover closes it (Esc does the same). */
function windowPointerDown(event: PointerEvent): void {
  if (!linkConfirm) return;
  const el = event.target as Element | null;
  if (el?.closest('.cg-link-pop')) return;
  cancelLink();
}
async function startLink(): Promise<void> {
  const pair = linkConfirm;
  if (!pair || pairing || !detail) return;
  const from = dotOf(pair.from);
  const to = dotOf(pair.to);
  if (!from || !to) return;
  // The stage the pair runs as must be on: the popover says so before Start is pressed, and Enter in the form obeys it too.
  if (linkStageOff(from, to, detail.actions.map((action) => action.name))) return;
  pairing = true;
  try {
    const since = store.navEpoch;
    const started = await envSession(scopeId, detail.name, linkPairInput(from, to));
    linkRunning = { from, to, sessionId: started.id };
    cancelLink();
    await store.openSession(scopeId, started.id, 'expand', since);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    pairing = false;
  }
}
/**
 * The missing-service popover's primary action: the same draft as the lane's runbook sparkle (shared `draftRepoRunbook`),
 * for the lane dropped on. A K8s draft that cannot start yet opens K8sRunbookGate instead.
 */
async function draftMissingRunbook(ref: LinkDotRef): Promise<void> {
  if (!env || draftingMissing || !detail) return;
  const target = repos?.repos.find((item) => item.name === ref.lane) ?? null;
  const repo = target ? target.repo ?? target.name : ref.lane;
  const worktree = target ? target.dir ?? target.worktree ?? null : null;
  const key = linkDotId(ref);
  draftingMissing = key;
  try {
    const blocked = await draftRepoRunbook({ scopeId, change: detail.name, status: env, stageOn: !!featureEnv, repo, worktree, env: ref.env });
    cancelLink();
    if (blocked) runbookGate = blocked;
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    draftingMissing = null;
  }
}
/**
 * Whether the lanes show the repo's environments: the same rule ChangeRepos uses to draw its env rows (an env.json that
 * describes something, a problem with it, its runbook, or the K8s env stage). The graph reserves room for both rows
 * under each repo's line when it does.
 */
const envRowsShown = $derived(!!env && (!!env.manifest || !!env.error || env.runbook || !!featureEnv));

/** The explanation of the quiet second line a change-wide action carries inside its button. */
const WIDE_TIP = 'Affects every code repo of this change: one session for the whole change';

// ---- The picked items: one step (or lane, link, related PR) per lane, and one for the trunk's own items. ----
// A lane's detail opens inside its band; the trunk and the related pull requests have no lane, so theirs hangs under the
// drawing. Picking another item of the same lane replaces it; picking the same one again (or the ✕) closes it.
let picked = $state<{ change: string; ids: Record<string, string>; last: string | null } | null>(null);
const pickedIds = $derived(picked && picked.change === change ? picked.ids : {});
/** The task bar at the top of the column: the one place the change's task count and bar live (never inside a detail). */
const tasksAtRest = $derived(!!detail && !detail.archived && !!detail.taskList && detail.taskList.total > 0);
/** Which selection slot an id belongs to: its lane's name, or 'trunk' (the change's own steps) / 'other' (related PRs). */
function slotOf(id: string): string {
  if (!graph) return 'trunk';
  const lane = laneOf(graph, id);
  if (lane) return lane.name;
  const named = graph.lanes.find((item) => repoId(item.name) === id);
  if (named) return named.name;
  const linked = graph.lanes.find((item) => item.links.some((link) => link.id === id));
  if (linked) return linked.name;
  if (graph.start.some((item) => item.id === id) || graph.end.some((item) => item.id === id)) return 'trunk';
  return 'other';
}
const selectedIds = $derived.by(() => {
  const out = new Set<string>();
  if (!graph) return out;
  for (const id of Object.values(pickedIds)) if (nodeById(graph, id) || zoomOf(id)) out.add(id);
  return out;
});
/** The guide line and the panel pointer follow the item picked last. */
const activeId = $derived.by(() => {
  const id = picked?.change === change ? picked.last : null;
  return id && selectedIds.has(id) ? id : [...selectedIds][0] ?? null;
});
/** Each lane's open step detail: lane name -> the picked id (node, link line or the lane itself). */
const openDetails = $derived.by(() => {
  const out: Record<string, string> = {};
  if (!graph) return out;
  for (const [slot, id] of Object.entries(pickedIds)) if (graph.lanes.some((lane) => lane.name === slot)) out[slot] = id;
  return out;
});
let anchor = $state<number | null>(null);

/** The link ids a lane's open detail lists: its Link half, a drawn line between lanes, or the repo's own env rows. */
function linkIdsShown(laneName: string, id: string): Array<LocalEnvStatus['links'][number]['id']> {
  const lane = graph?.lanes.find((item) => item.name === laneName);
  if (!lane) return [];
  const dot = linkDotOf(id);
  if (dot && dot.lane === laneName) return lane.linkIds[dot.env];
  const line = graph!.lanes.flatMap((item) => item.links).find((item) => item.id === id);
  if (line) return line.ids;
  if (id === repoId(laneName)) {
    const incoming = new Set([...lane.incomingIds.local, ...lane.incomingIds.k8s]);
    return [...lane.linkIds.local, ...lane.linkIds.k8s].filter((linkId) => !incoming.has(linkId));
  }
  return [];
}
/** Incoming links of this lane another lane's open detail already shows with its controls: listed here without a second control. */
function passiveLinksFor(laneName: string, id: string): Array<LocalEnvStatus['links'][number]['id']> {
  const lane = graph?.lanes.find((item) => item.name === laneName);
  const dot = linkDotOf(id);
  if (!lane || !dot || dot.lane !== laneName) return [];
  const incoming = lane.incomingIds[dot.env];
  if (!incoming.length) return [];
  const elsewhere = new Set<string>();
  for (const [otherLane, otherId] of Object.entries(openDetails)) {
    if (otherLane === laneName) continue;
    for (const linkId of linkIdsShown(otherLane, otherId)) elsewhere.add(String(linkId));
  }
  return incoming.filter((linkId) => elsewhere.has(String(linkId)));
}

type Zoom = {
  /** The picked item this panel describes (a node, a lane, a link line, a related PR or the track row). */
  id: string;
  where: string;
  hue: string;
  label: string;
  state: GraphState;
  /** The one-word state under the header: a link reads linked / not linked / unknown. */
  word: string;
  running: boolean;
  text: string;
  actions: GraphAction[];
  step: OpenSpecStep | null;
  body: 'propose' | 'review' | 'apply' | 'commit' | 'none' | 'related' | { code: Extract<CodeFocus, { part: 'repo' }> };
  lane: string | null;
};

/** The body kind panelDetailText uses for a picked item. */
function panelBodyOf(z: Zoom): PanelBodyKind {
  if (typeof z.body === 'string') return z.body === 'none' ? 'plain' : z.body;
  return z.body.code.show === 'env' ? 'env' : z.body.code.show === 'pr' ? 'pr' : 'repo';
}

function zoomOf(id: string): Zoom | null {
  if (!graph) return null;
  const node = nodeById(graph, id);
  if (node) {
    const lane = laneOf(graph, id);
    const step = node.linkEnv ? 'Link' : node.id.slice(node.id.indexOf(':') + 1);
    const specs = lane ? graph.lanes[lane.index]!.kind === 'specs' : false;
    // The specs lane is not a code repo: its dots have no Code row, env rows or Checks files to open under them.
    const code = (show: 'env' | 'pr', links?: Array<LocalEnvStatus['links'][number]['id']>) => (lane && !specs ? { code: { part: 'repo' as const, repo: lane.name, show, ...(links ? { links } : {}) } } : 'none' as const);
    // A Link half opens only its own environment's rows, which already name each target and its state: no prose repeats them.
    const linkIds = node.linkEnv && lane ? graph.lanes[lane.index]!.linkIds[node.linkEnv] : [];
    // A step's detail adds what its dot does not: Push (the unpushed commits, the action) draws nothing under its text,
    // since the repo's line and its buttons are already the lane box the panel hangs under.
    const body: Zoom['body'] = id === 'trunk:Propose' ? 'propose'
      : id === 'trunk:Review' ? 'review'
        : step === 'Apply' ? 'apply'
          : step === 'Commit' ? (specs ? 'none' : 'commit')
            : step === 'Link' ? (linkIds.length ? code('env', linkIds) : 'none')
              : step === 'PR' ? code('pr')
                : 'none';
    return {
      id, where: lane ? repoLabel(lane.name) : 'Change', hue: lane ? graphLaneHue(graph, lane.index) : TRUNK_HUE,
      label: node.linkEnv ? `${node.label} link` : node.label, state: node.state, running: node.running,
      word: stateWord(node.state, node.running, node.word),
      text: node.linkEnv && linkIds.length ? '' : node.detail, actions: node.actions, step: menuStepOf(id), body, lane: lane?.name ?? null,
    };
  }
  const laneIndex = graph.lanes.findIndex((lane) => repoId(lane.name) === id);
  if (laneIndex >= 0) {
    const lane = graph.lanes[laneIndex]!;
    const current = lane.nodes.find((item) => item.state !== 'done' && item.state !== 'todo') ?? null;
    const ahead = lane.nodes.find((item) => item.state === 'todo') ?? null;
    const state = current?.state ?? (ahead ? 'current' : 'done') as GraphState;
    return {
      id, where: repoLabel(lane.name), hue: graphLaneHue(graph, laneIndex), label: 'Repo', state, running: current?.running ?? false, word: stateWord(state, current?.running ?? false),
      text: current ? `Now at ${current.label}: ${current.detail}` : ahead ? `Next on this branch: ${ahead.label}. ${ahead.detail}` : 'Every step of this branch is done.',
      actions: [], step: null,
      body: lane.kind === 'specs' ? 'none' : { code: { part: 'repo', repo: lane.name, show: 'rest' } }, lane: lane.name,
    };
  }
  for (const [index, lane] of graph.lanes.entries()) {
    for (const link of lane.links) {
      if (link.id !== id) continue;
      return {
        id, where: `${repoLabel(lane.name)} → ${repoLabel(link.to)}`, hue: graphLaneHue(graph, index),
        label: `${LINK_ENV_LABEL[link.env]} link`, state: link.state, running: false, word: linkStateWord(link.state),
        text: link.env === 'k8s'
          ? 'Calls the feature deployment in the cluster. Linking writes the ConfigMap key and restarts the approved deployment; unlinking restores the recorded value.'
          : 'Calls the local service on this computer. Unlinking writes the setting back; restart the service to read it.',
        actions: [], step: null,
        body: { code: { part: 'repo', repo: lane.name, show: 'env', links: link.ids } }, lane: lane.name,
      };
    }
  }
  const pr = graph.related.find((item) => item.id === id);
  if (pr) return { id, where: pr.label, hue: 'var(--muted)', label: 'Related PR', state: pr.state, running: false, word: stateWord(pr.state, false, pr.word), text: pr.detail, actions: [{ kind: 'url', url: pr.url, label: 'Open on GitHub' }], step: null, body: 'related', lane: null };
  if (id === TRACK_ID) {
    return {
      id, where: 'Change', hue: TRUNK_HUE, label: 'Related PRs', state: 'todo', running: false, word: STATE_WORD.todo,
      text: 'Pull requests of other repos this change waits for (a library or an API that must merge first). Sync waits for them too.',
      actions: [], step: null, body: 'related', lane: null,
    };
  }
  return null;
}

/** The trunk's own panel (Propose, Review, Sync, Archive, a related pull request): the only one under the drawing. */
/** The trunk item whose detail is open under the trunk's line (Propose, Review, Sync, Archive). */
const openTrunk = $derived.by(() => {
  const id = pickedIds.trunk;
  if (!id || !graph) return null;
  return graph.start.some((item) => item.id === id) || graph.end.some((item) => item.id === id) ? id : null;
});
/** The only panel left under the drawing: the related pull requests, which have no branch to hang their detail under. */
const zoom = $derived.by(() => {
  const slot = pickedIds.other ?? null;
  return slot ? zoomOf(slot) : null;
});
/** Whether a picked item's detail already carries the Checks strip (the Apply panel): an archived change then hides its
 * standing strip below the drawing so the checks are never listed twice. */
const checksInDetail = $derived(Object.values(pickedIds).some((id) => zoomOf(id)?.body === 'apply'));

function pick(id: string): void {
  if (!change) return;
  const ids = togglePick(pickedIds, slotOf(id), id);
  picked = { change, ids, last: id in ids ? id : null };
}

/** Closes one slot's detail (the ✕ in its header): the lane's, or the trunk's. */
function closeDetail(slot: string): void {
  if (!change || !(slot in pickedIds)) return;
  const ids = { ...pickedIds };
  delete ids[slot];
  picked = { change, ids, last: picked?.last === pickedIds[slot] ? null : picked?.last ?? null };
}

// ---- Actions. ----
let busy = $state<string | null>(null);

/**
 * Opens the session a running button stands for. False when the reading is stale and that session is gone, so the
 * caller falls back to starting the stage or the check as the button normally does.
 */
async function openRunning(sessionId: string | undefined): Promise<boolean> {
  if (!sessionId) return false;
  if (!store.app?.sessions?.some((session) => session.id === sessionId)) {
    store.toast('info', 'That session is no longer running: starting a new one.');
    return false;
  }
  await store.openSession(scopeId, sessionId);
  return true;
}

async function run(action: GraphAction): Promise<void> {
  if (!change || !detail || busy) return;
  busy = action.label;
  try {
    if (action.kind === 'stage') {
      // A button with a session already working on it opens that session instead of starting a second one.
      if (!(action.running && await openRunning(action.sessionId))) await openStageDraft(scopeId, change, action.stage);
    } else if (action.kind === 'session') await store.openSession(scopeId, action.sessionId);
    else if (action.kind === 'url') await openExternal(action.url);
    else if (!(action.running && await openRunning(action.sessionId))) await startChecks(scopeId, detail, [action.name]);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

/** The one button: opens the session that waits or works, or starts the next step. */
async function pressNow(): Promise<void> {
  const button = now.button;
  if (!button) return;
  if (button.kind === 'step') await runNext(button.step);
  else await store.openSession(scopeId, button.sessionId);
}

let startingNext = $state<string | null>(null);
async function runNext(option: GraphNext): Promise<void> {
  if (!detail || startingNext) return;
  nextWhyOpen = false;
  startingNext = option.label;
  try {
    if (option.running) {
      if (!(await openRunning(option.running.sessionId))) await openStageDraft(scopeId, detail.id, option.running.stage);
    } else if (option.runsChecks) await startNext(scopeId, detail);
    else if (option.stage) await openStageDraft(scopeId, detail.id, option.stage);
    else if (option.prompt) {
      const master = await openChangeMaster(scopeId, detail.id);
      if (store.sessionId === master.id) await store.sendMessage(option.prompt);
    }
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    startingNext = null;
  }
}

/** The Quick archive confirmation, asked from the Archive step panel and shown right under its actions. */
let quickArchive = $state(false);
// The question belongs to the panel it was asked in: another change or another picked item starts closed.
$effect(() => {
  void detailId;
  void picked;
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

/** The uncommitted files of a repo, from the Checks report (it reads where the code last changed). */
function dirtyOf(lane: string): { count: number; files: string[] } | null {
  const place = checks?.code.find((item) => item.name === lane || item.name.endsWith(`/${lane}`) || lane.endsWith(`/${item.name}`));
  return place && place.dirty ? { count: place.dirty, files: place.dirtyFiles ?? [] } : null;
}
</script>

<!-- The repo's real Code row, with its controls, used as the heading of its branch lane; with an environment it carries
     the repo's Local env and K8s env rows under it. -->
{#snippet laneCode({ lane }: { lane: GraphLane })}
  {#if lane.kind === 'specs'}
    {@const store = repos?.store ?? null}
    <!-- The store's own lane: its name, then the repo and branch the change files are on. No services, so one row. -->
    <div class="cg-specs-head" data-tip-immediate data-tip="Specs: the change's OpenSpec files, committed and reviewed in the store repo">
      <Icon name="file-text" size={12} />
      <button type="button" class="cg-specs-pick" aria-pressed={selectedIds.has(repoId(lane.name))} onclick={() => pick(repoId(lane.name))}>{SPECS_LANE_LABEL}</button>
      {#if store?.repo}<span class="cg-specs-meta">{`${store.repo.split('/').pop()}${store.current ? ` · ${store.current}` : ''}`}</span>{/if}
    </div>
  {:else if !detail!.archived}
    <ChangeRepos {scopeId} change={detail!.name} {featureEnv} hues={laneHues}
      focus={{ part: 'repo', repo: lane.name, show: envRowsShown ? 'lane' : 'head' }} onPick={() => pick(repoId(lane.name))}
      picked={selectedIds.has(repoId(lane.name))} bind:mode={codeMode} />
  {/if}
{/snippet}

<svelte:window onkeydown={windowKeydown} onpointerdown={windowPointerDown} />

{#snippet linkPopover({ from, to }: { from: LinkDotRef; to: LinkDotRef })}
  {@const fromDot = dotOf(from)}
  {@const toDot = dotOf(to)}
  {@const missing = linkMissingOf(from, to, linkDots)}
  {@const need = missing[0] ?? null}
  {#if need}
    {@const needKey = linkDotId(need)}
    <form class="cg-link-form" tabindex="-1" use:focusPop aria-label={`Draft the ${LINK_ENV_LABEL[need.env]} runbook to link`}
      onsubmit={(event) => { event.preventDefault(); void draftMissingRunbook(need); }}>
      <p class="cg-link-pair">{repoLabel(from.lane)} → {repoLabel(to.lane)}</p>
      <p class="cg-link-missing" role="status">{linkMissingText(need.env, repoLabel(need.lane), missing[1] ? repoLabel(missing[1].lane) : undefined)}</p>
      <div class="cg-link-pop-actions">
        <Button size="sm" variant="primary" type="submit" busy={draftingMissing === needKey} disabled={!!draftingMissing || !env}>{linkMissingAction(need.env)}</Button>
        <Button size="sm" quiet type="button" onclick={cancelLink}>Cancel</Button>
      </div>
    </form>
  {:else}
    {@const blocked = fromDot && toDot ? linkStageOff(fromDot, toDot, stageNames) : null}
    <form class="cg-link-form" tabindex="-1" use:focusPop aria-label="Link two services"
      onsubmit={(event) => { event.preventDefault(); void startLink(); }}>
      <p class="cg-link-pair">{fromDot && toDot ? linkPairLabel(fromDot, toDot) : `${from.lane} → ${to.lane}`}</p>
      {#if blocked}<p class="cg-link-off" role="status">{blocked}</p>{/if}
      <div class="cg-link-pop-actions">
        <Button size="sm" variant="primary" type="submit" busy={pairing} disabled={pairing || !!blocked}>Start</Button>
        <Button size="sm" quiet type="button" onclick={cancelLink}>Cancel</Button>
      </div>
    </form>
  {/if}
{/snippet}

<div class="os-progress-col cg-col">
  {#if overviewError && !overview}
    <div class="os-banner err cg-pad" role="alert">{overviewError}</div>
  {:else if !overview}
    <Loading what="the change" class="cg-pad" />
  {:else if view.waiting}
    <EmptyState line class="cg-pad">Waiting for <strong>{view.waiting}</strong>. It is not in the checked-out branch yet. Switch to its branch, or pick another change in the workspace header above.</EmptyState>
  {:else if !change}
    <EmptyState line class="cg-pad">No change yet. Ask the Workspace Master to create one, or use <strong>New change…</strong> in the workspace header above.</EmptyState>
  {:else if !detail || !graph}
    {#if watch.error}
      <div class="os-banner err cg-pad" role="alert">{watch.error}</div>
    {:else}
      <Loading what="the change" class="cg-pad" />
    {/if}
  {:else}
    <div class="cg-top">
      <div class="cg-title">
        <div class="cg-title-row">
          {#each headerLinks as link (link.icon)}
            <IconButton immediate quiet size="sm" class="cg-title-link" icon={link.icon} label={link.label} title={link.title} onclick={() => void openExternal(link.url)} />
          {/each}
          <div class="os-change-title" data-tip-immediate data-tip={detail.path}>{detail.title}</div>
          {#if questions.length > 0}
            <!-- Clarify's questions and answers, at rest as OpenSpec progress had them on its Propose row: the chat gives
                 way to them (ScopePage's QuestionLog). The Propose step panel carries the same toggle. -->
            <button type="button" class="ws-action-bubble ws-qa-bubble ws-stage-qa cg-qa-top" aria-pressed={qaOpen}
              aria-label={`Clarify questions and answers (${questions.length})`} data-tip-immediate data-tip="Show the questions and answers recorded in Clarify"
              onclick={() => progressView.toggleQa(scopeId, detail.id)}><Icon name="message-circle-question" size={12} /> Clarify · {questions.length}</button>
          {/if}
        </div>
        {#if overview.schema.error}<div class="os-banner warn small" role="status">{overview.schema.error}</div>{/if}
        {#if othersNeeding.length}
          <div class="os-needs-row" role="group" aria-label="Other changes that need you">
            {#each othersNeeding as other (other)}
              <button type="button" class="ws-tag warn ws-tag-button" aria-label={`${other} needs you`} data-tip-immediate data-tip={`Show ${other}: a session waits for you`} onclick={() => progressView.choose(scopeId, other)}>
                <span class="ws-ask-icon" aria-hidden="true">?</span>{other}
              </button>
            {/each}
          </div>
        {/if}
        {#if now.line}<p class="cg-now {now.tone}" role="status" data-tip={now.line}>{now.line}{#if updating && factsRead}<span class="cg-updating">Updating…</span>{/if}</p>{/if}
        {#if validity}<button type="button" class="cg-valid {validity.ok ? 'ok' : 'err'}" data-tip-immediate data-tip={validity.tip} onclick={() => store.pickScopeView('validate')}><Icon name={validity.ok ? 'circle-check' : 'circle-x'} size={12} />{validity.text}</button>{/if}
        {#if detail.archived}<p class="ws-faint small os-archived-note"><Icon name="check" size={12} /> This change is archived</p>{/if}
      </div>

      <FilesRow {scopeId} {detail} onOpen={(id) => (artifact = id)} />

      {#if tasksAtRest && detail.taskList}
        <TaskChecklist list={detail.taskList} active={applying} onOpen={tasksOpen ? () => (artifact = 'tasks') : null} />
      {/if}

      {#if !detail.archived && (now.button || now.others.length)}
        <div class="cg-next" role="group" aria-label="Next step">
          {#if now.button}
            <!-- The one thing to do now. Raw because it carries the primary Next look and running sheen (.ws-next-btn) the kit has no variant for. -->
            <button type="button" class={`ws-next-btn os-next-btn cg-next-lead ${startingNext ? 'is-running' : ''}`} disabled={!!startingNext}
              data-tip-immediate data-tip={now.button.kind === 'step' && now.button.step.scope === 'change' ? WIDE_TIP : undefined} onclick={() => void pressNow()}>
              {#if startingNext}<span class="ws-spinner" aria-hidden="true"></span>{/if}<span class="ws-btn-label">{now.button.label}</span>
            </button>
          {/if}
          {#if now.others.length}
            <MenuButton label="Other steps" text="Other steps" size="md" disabled={!!startingNext}>
              {#snippet children()}
                {#each now.others as option, index (index)}
                  <MenuItem immediate disabled={!canStart(option)} title={option.running ? `${option.running.stage} is already running: opens its session` : option.reason || undefined}
                    onclick={() => void runNext(option)}><span class="cg-step-name">{option.label}{#if stageLine(option.stage ?? option.label)}<span class="cg-step-line">{stageLine(option.stage ?? option.label)}</span>{/if}</span>{#if option.scope === 'change'}<span class="cg-next-wide">all repos</span>{/if}</MenuItem>
                {/each}
                <MenuItem onclick={() => (nextWhyOpen = !nextWhyOpen)}>Why these steps?</MenuItem>
              {/snippet}
            </MenuButton>
          {/if}
          {#if leadLine}<span class="cg-step-line cg-lead-line">{leadLine}</span>{/if}
          {#if nextWhyOpen}
            <div class="cg-next-reasons" class:warn={nextHasWarning}>
              <div class="cg-next-reasons-head"><span class="cg-next-reasons-title">Why these steps</span><IconButton quiet size="sm" action="close" label="Close" onclick={() => (nextWhyOpen = false)} /></div>
              <ul class="cg-next-reason-list">
                {#each nextChoices as reasonFor, order (order)}
                  <li>
                    <strong>{reasonFor.label}</strong>
                    {#if reasonFor.reason}<span>{reasonFor.reason}</span>{/if}
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
        </div>
      {/if}
    </div>

    <div class="cg-merged">
      {#if !detail.archived}
        <!-- The Code section owns the header and Other services above the drawing and the add-repo controls right under it;
             the picked item's panel follows them as its second snippet. -->
        {#key `${scopeId}\n${detail.name}`}
          <ChangeRepos {scopeId} change={detail.name} {featureEnv} hues={laneHues} embedded bind:mode={codeMode}>
            {#snippet children()}
              <div class="cg-graph">
                <ChangeGraph {graph} selected={selectedIds} active={activeId} openDetails={openDetails} laneDetail={laneStepDetail}
                  openTrunk={openTrunk} trunkDetail={trunkStepDetail} onPick={pick} labelOf={repoLabel} bind:anchor
                  laneHead={laneCode} lanesWithEnv={envRowsShown}
                  {linkDots} {linkLine} linkRunning={!!linkRunning} {linkConfirm} {linkPopover} onLinkConfirm={confirmLink} />
                <!-- The warning box under the graph already says it: never the same line twice. -->
                {#if graph.empty && graph.empty !== repos?.warning}<p class="ws-faint small cg-pad">{graph.empty}</p>{/if}
              </div>
            {/snippet}
            {#snippet panel()}
    {#if zoom && detail}{@render stepDetail(zoom, zoom.lane !== null ? zoom.lane : zoom.id === TRACK_ID || zoom.body === 'related' ? 'other' : 'trunk', detail)}{/if}
            {/snippet}
          </ChangeRepos>
        {/key}
      {:else}
        <div class="cg-graph">
          <ChangeGraph {graph} selected={selectedIds} active={activeId} openDetails={openDetails} laneDetail={laneStepDetail}
            openTrunk={openTrunk} trunkDetail={trunkStepDetail} onPick={pick} labelOf={repoLabel} bind:anchor />
          {#if graph.empty}<p class="ws-faint small cg-pad">{graph.empty}</p>{/if}
        </div>
        <!-- The picked item's panel hangs under an archived change's drawing too (a lane's detail inside its band, the
             trunk's and the Related PRs panel below the graph), so the same picks open it as on an active change. -->
        {#if zoom && detail}{@render stepDetail(zoom, zoom.lane !== null ? zoom.lane : zoom.id === TRACK_ID || zoom.body === 'related' ? 'other' : 'trunk', detail)}{/if}
        <!-- An archived change has no repo rows to carry the Checks strip; it still shows what the last checks found,
             unless the open detail is an Apply panel, which already carries it. -->
        {#if !checksInDetail}<div class="cg-archived-checks"><ChecksStrip {scopeId} {detail} /></div>{/if}
      {/if}
    </div>
  {/if}
</div>

{#snippet stepDetail(z: Zoom, slot: string, detail: ChangeDetail, floating = true, passive: Array<LocalEnvStatus['links'][number]['id']> = [])}
  {#if z}
    {@const items = stepPanelActions(detail, z.step, z.actions, nextStep?.stage ?? null, checkNames.names(scopeId, detail.id), menuStagesOf(z.id))}
    {@const ready = items.filter((entry) => !entry.disabled)}
    {@const waiting = items.filter((entry) => entry.disabled)}
    {@const bodyText = panelDetailText({ id: z.id, label: z.label, state: z.state, body: panelBodyOf(z), text: z.text, reviewGate: detail.reviewGate, reviewOverride: detail.reviewOverride })}
    <!-- The step panel: a z on the picked item. Its head is the step rail's row; its pointer sits under the item. -->
    <section class="cg-zoom" class:cg-inline={!floating} aria-label={`${z.where}: ${z.label}`}>
      {#if floating && anchor !== null}<span class="cg-caret" style:left={`${Math.max(6, anchor - 14)}px`} aria-hidden="true"></span>{/if}
      <div class="cg-zoom-head">
        <strong class="ws-stage-name cg-detail-title">{z.label}</strong>
        {#if z.id === 'trunk:Propose' && questions.length > 0}
          <button type="button" class="ws-action-bubble ws-qa-bubble ws-stage-qa" aria-pressed={qaOpen}
            aria-label={`Clarify questions and answers (${questions.length})`} data-tip-immediate data-tip="Show the questions and answers recorded in Clarify"
            onclick={() => progressView.toggleQa(scopeId, detail.id)}><Icon name="message-circle-question" size={12} /> Clarify · {questions.length}</button>
        {/if}
        <IconButton immediate quiet action="close" label="Close the step detail" title="Close this detail (pick the step again to reopen it)" onclick={() => closeDetail(slot)} />
      </div>
      <div class="cg-zoom-body">
        {#if bodyText}<p class="cg-text">{bodyText}</p>{/if}
        {#if ready.length}
          <div class="cg-actions">
            {#each ready as entry (entry.key)}
              {@const working = busy === entry.label || !!entry.running}
              {#if entry.primary}
                <button type="button" class={`ws-next-btn os-next-btn ${working ? 'is-running' : ''}`} disabled={!!busy}
                  data-tip-immediate data-tip={entry.tip ?? undefined} onclick={() => act(entry)}>
                  {#if working}<Spinner size={11} />{:else}<Icon name="play" size={12} />{/if}
                  {#if entry.scope === 'change'}<span class="ws-btn-stack"><span class="ws-btn-label">{entry.label}</span><span class="ws-btn-note" data-tip-immediate data-tip={WIDE_TIP}>all repos</span></span>{:else}<span class="ws-btn-label">{entry.label}</span>{/if}
                </button>
              {:else}
                <Button immediate size="sm" class={entry.running ? 'is-running' : ''} busy={busy === entry.label} title={entry.tip ?? undefined}
                  note={entry.scope === 'change' ? 'all repos' : undefined} noteTip={WIDE_TIP} onclick={() => act(entry)}>{entry.label}</Button>
              {/if}
              {#if stageLine(entry.label)}<span class="cg-step-line cg-step-beside">{stageLine(entry.label)}</span>{/if}
            {/each}
          </div>
        {/if}
        {#if waiting.length}
          <ul class="cg-waiting" aria-label="Not available yet">
            {#each waiting as entry (entry.key)}
              <li class="cg-wait-row">
                <Button immediate size="sm" disabled title={entry.tip ?? entry.reason ?? undefined}
                  note={entry.scope === 'change' ? 'all repos' : undefined} noteTip={WIDE_TIP}>{entry.label}</Button>
                <span class="cg-wait-why">{#if stageLine(entry.label)}<span class="cg-step-line">{stageLine(entry.label)}</span>{/if}{entry.reason ?? ''}</span>
              </li>
            {/each}
          </ul>
        {/if}
        {#if z.step === 'Archive'}<QuickArchive {scopeId} {detail} bind:asking={quickArchive} />{/if}

        {#if z.body === 'review'}
          {#if detail.reviewGate}
            <div class="ws-lock-row">
              <span class="ws-faint small"><span aria-hidden="true">🔒</span> Apply is locked: {detail.reviewGate}</span>
              <Button immediate size="sm" title="Start Apply even though review.md does not pass (stored for this change)" onclick={() => void setOverride(true)}>Apply anyway</Button>
            </div>
          {:else if detail.reviewOverride}
            <div class="ws-lock-row">
              <Chip tone="warn" immediate title="The review gate is open for this change">Apply anyway is on
                <button type="button" class="os-link small" onclick={() => void setOverride(false)}>undo</button></Chip>
            </div>
          {/if}
        {:else if z.body === 'apply'}
          <ChecksStrip {scopeId} {detail} />
        {:else if z.body === 'commit'}
          {@const dirty = z.lane ? dirtyOf(z.lane) : null}
          {#if dirty}
            <ul class="cg-files" aria-label="Uncommitted files">
              {#each dirty.files as file (file)}<li>{file}</li>{/each}
              {#if dirty.count > dirty.files.length}<li class="ws-faint">and {dirty.count - dirty.files.length} more</li>{/if}
            </ul>
          {/if}
        {:else if z.body === 'related'}
          {#key `${scopeId}\n${detail.name}`}<RelatedPrs {scopeId} change={detail.name} archived={detail.archived} />{/key}
        {:else if typeof z.body === 'object'}
          {@const focus = passive.length ? { ...z.body.code, passiveLinks: passive } : z.body.code}
          {#key `${scopeId}\n${detail.name}\n${z.id}`}
            <ChangeRepos {scopeId} change={detail.name} {featureEnv} {focus} hues={laneHues} allEnvs bind:mode={codeMode} />
          {/key}
        {/if}
      </div>
    </section>
  {/if}
{/snippet}

{#snippet trunkStepDetail(item: { id: string })}
  {@const inner = zoomOf(item.id)}
  {#if inner && detail}{@render stepDetail(inner, 'trunk', detail, false)}{/if}
{/snippet}

{#snippet laneStepDetail(lane: { lane: GraphLane; index: number; id: string })}
  {@const inner = zoomOf(lane.id)}
  {#if inner && detail}{@render stepDetail(inner, lane.lane.name, detail, false, passiveLinksFor(lane.lane.name, lane.id))}{/if}
{/snippet}

{#if artifact && detail}
  <ArtifactOverlay {scopeId} {detail} {artifact} onClose={() => (artifact = null)} onReload={() => watch.load()} />
{/if}

{#if runbookGate}
  <K8sRunbookGate repo={runbookGate.repo} stageOn={runbookGate.stageOn} mcpReady={runbookGate.mcpReady}
    onStages={() => { runbookGate = null; store.openSettingsTab('openspec'); }}
    onApp={() => { runbookGate = null; store.openSettings('app', 'mcp', KUBERNETES_MCP); }}
    onClose={() => (runbookGate = null)} />
{/if}

<style>
  .cg-col { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding-top: 2px; font-size: var(--type-hint); }
  .cg-pad { padding: 0 10px; }
  /* The top of the tab (title, artifacts, Next suggestions) shares one inset and one rhythm. */
  .cg-top { display: grid; gap: 6px; min-width: 0; padding: 4px 10px 0; }
  /* Both the Code controls and the drawing live in one surface: a single rule separates them from the change head. */
  .cg-merged { display: grid; gap: 6px; min-width: 0; padding-top: 4px; border-top: 1px solid var(--border); }
  /* The drawing runs the full panel width (it scrolls sideways on its own); the step panel keeps the column inset. */
  .cg-graph { min-width: 0; padding-top: 0; border-top: 0; }
  .cg-title { display: grid; gap: 4px; min-width: 0; }
  .cg-title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; min-width: 0; }
  /* The Jira link sits just before the change name, a quiet header icon beside the title. */
  .cg-title-row :global(.cg-title-link) { flex: none; }
  .cg-title-row :global(.cg-title-link + .cg-title-link) { margin-left: -4px; }
  /* The specs lane's head: one row like a repo's Code row (icon, name, then where the files are), in the lane's hue. */
  .cg-specs-head { display: flex; align-items: center; gap: 6px; min-width: 0; width: 100%; padding-left: 8px; font-size: var(--type-hint); color: var(--lane-hue); }
  .cg-specs-pick { flex: none; padding: 1px 3px; border: 1px solid transparent; background: transparent; color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
  .cg-specs-pick:hover { text-decoration: underline; }
  .cg-specs-pick[aria-pressed="true"] { border-color: var(--primary); }
  .cg-specs-pick:focus-visible { outline: 1px solid var(--primary); }
  .cg-specs-meta { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--faint); }
  .cg-archived-checks { padding: 0 10px; }
  /* What the change is doing, in one line under its name; the colour says whether it waits for the user. */
  .cg-now { margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-control); color: var(--muted); }
  .cg-updating { margin-left: 8px; font-size: var(--type-hint); color: var(--faint); }
  .cg-now.needs { color: var(--primary); }
  .cg-now.error { color: var(--error); white-space: normal; overflow-wrap: anywhere; }
  .cg-now.running { color: var(--text); }
  .cg-next { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
  .cg-next .cg-next-lead.ws-next-btn { flex: none; box-sizing: border-box; height: var(--ctl-md); min-height: var(--ctl-md); padding: 0 12px; font-size: var(--type-hint); line-height: 1.15; align-items: center; }
  .cg-step-name { display: grid; min-width: 0; text-align: left; }
  .cg-step-name .cg-step-line { max-width: 260px; }
  .cg-step-line { display: block; font-size: var(--type-hint); font-weight: 400; line-height: 1.4; color: var(--faint); white-space: normal; }
  .cg-lead-line { flex-basis: 100%; }
  .cg-step-beside { flex: 1 1 160px; min-width: 0; }
  .cg-valid { display: inline-flex; align-items: center; justify-self: start; gap: 4px; padding: 0; border: 0; background: none; font: inherit; font-size: var(--type-hint); color: var(--muted); cursor: pointer; }
  .cg-valid:hover { color: var(--text); text-decoration: underline; }
  .cg-valid.err { color: var(--warn); }
  .cg-next-wide { margin-left: auto; padding-left: 16px; color: var(--faint); }
  .cg-next-reasons { flex-basis: 100%; display: grid; gap: 6px; min-width: 0; padding: 8px 10px 9px; border: 1px solid var(--border); border-left: 2px solid var(--border-strong); background: var(--surface-panel); }
  .cg-next-reasons.warn { border-left-color: var(--warn); }
  .cg-next-reasons-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .cg-next-reasons-title { font-size: var(--type-hint); font-weight: 600; color: var(--muted); }
  .cg-next-reason-list { list-style: none; display: grid; gap: 4px; min-width: 0; margin: 0; padding: 0; }
  .cg-next-reason-list li { min-width: 0; font-size: var(--type-hint); line-height: 1.4; color: var(--muted); overflow-wrap: anywhere; }
  .cg-next-reason-list li + li { padding-top: 5px; border-top: 1px solid color-mix(in srgb, var(--border) 55%, transparent); }
  .cg-next-reason-list strong { margin-right: 4px; font-weight: 600; color: var(--text); }
  /* The step panel: the progress column's own parts in a frame whose amber top edge and pointer tie it to the picked item. */
  .cg-zoom { position: relative; display: grid; margin: 0 10px 10px; border: 1px solid var(--border); border-top: 2px solid var(--primary); background: var(--surface-panel); }
  /* An action that runs once for the whole change says so inside its button, on a second line: smaller and quieter (the
     kit's own stack/note classes, so it is one implementation with the kit's Button and the Next row). */
  /* Inside a lane (the graph draws its box and its hue edge): no card of its own, and its own padding. */
  .cg-zoom.cg-inline { margin: 0; border: 0; background: transparent; }
  /* Inside the graph's detail the container is the one surface: the step head and any block under it keep their text
     and controls but draw no background or left border of their own (the detail container has both). */
  :global(.cg-trunk-detail) .cg-zoom :global(.ws-rail-step),
  :global(.cg-lane-detail) .cg-zoom :global(.ws-rail-step) { border-left: 0; background: transparent; }
  :global(.cg-trunk-detail) .cg-zoom :global(.os-banner),
  :global(.cg-lane-detail) .cg-zoom :global(.os-banner),
  :global(.cg-trunk-detail) .cg-zoom :global(.os-repo),
  :global(.cg-lane-detail) .cg-zoom :global(.os-repo) { border: 0; background: transparent; padding-left: 0; }
  :global(.cg-lane-head.on) :global(.os-repo) { border: 0; background: transparent; }
  /* The panel head already names the section: Related PRs keeps its actions without a second heading. */
  :global(.cg-zoom-body .os-related) { margin-top: 0; }
  :global(.cg-zoom-body .os-related .os-code-label) { display: none; }
  .cg-zoom.cg-inline .cg-zoom-body { padding: 2px 2px 4px; }
  .cg-caret { position: absolute; top: -8px; width: 0; height: 0; border-left: 6px solid transparent; border-right: 6px solid transparent; border-bottom: 6px solid var(--primary); }
  .cg-zoom-head { display: flex; align-items: center; gap: 6px; min-width: 0; margin: 0; padding: 2px 4px 0; }
  .cg-detail-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* The Clarify toggle shares the close button's height in the detail head. */
  .cg-zoom-head :global(.ws-qa-bubble) { box-sizing: border-box; height: var(--ctl-sm); min-height: var(--ctl-sm); padding-block: 0; display: inline-flex; align-items: center; }
  .cg-zoom-body { display: grid; gap: 6px; min-width: 0; padding: 0 10px 10px; }
  .cg-text { margin: 0; font-size: var(--type-hint); line-height: 1.45; color: var(--muted); overflow-wrap: anywhere; }
  .cg-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  /* One control height and one type size for every button of the row (the kit's md token): the primary lead, a
     two-line "all repos" one and a plain one-liner (Quick archive) line up, whatever their variant or label. */
  .cg-actions > button, .cg-actions > :global(button), .cg-actions > :global(a),
  .cg-wait-row > :global(button) {
    box-sizing: border-box; height: var(--ctl-md); min-height: var(--ctl-md); padding-block: 0;
    font-size: var(--type-hint); line-height: 1.15; align-items: center; justify-content: center;
  }
  .cg-actions .ws-next-btn { padding: 0 8px; }
  /* The confirm popover (drawn by ChangeGraph at the source dot): the pair's names, Start/Cancel. */
  .cg-link-form { display: grid; gap: 6px; outline: 0; }
  .cg-link-pair { margin: 0; font-size: var(--type-hint); font-weight: 600; line-height: 1.25; color: var(--text); overflow-wrap: anywhere; }
  /* Why the pair cannot start: the stage it needs is off, or a lane has no service in env.json yet (its runbook adds it). */
  .cg-link-off, .cg-link-missing { margin: 0; font-size: var(--type-hint); line-height: 1.35; color: var(--warn); overflow-wrap: anywhere; }
  .cg-link-pop-actions { display: flex; align-items: center; gap: 6px; }
  /* One control height and one type size for Start and Cancel: the primary and the quiet button line up. */
  .cg-link-pop-actions :global(button) { box-sizing: border-box; height: var(--ctl-md); min-height: var(--ctl-md); padding-block: 0; font-size: var(--type-hint); align-items: center; justify-content: center; }
  /* What the step offers but cannot run yet: the action stays visible and the sentence beside it says why. */
  .cg-waiting { list-style: none; display: grid; gap: 4px; min-width: 0; margin: 0; padding: 0; }
  .cg-wait-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; }
  .cg-wait-why { flex: 1 1 120px; min-width: 0; font-size: var(--type-hint); line-height: 1.4; color: var(--faint); overflow-wrap: anywhere; }
  .cg-files { margin: 0; padding: 0 0 0 14px; font-size: var(--type-hint); color: var(--muted); overflow-wrap: anywhere; }
</style>
