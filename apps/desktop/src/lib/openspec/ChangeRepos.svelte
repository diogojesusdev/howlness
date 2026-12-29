<script lang="ts">
import { keepFresh } from './refresh.svelte';
import Segmented from '../ui/Segmented.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import Button from '../ui/Button.svelte';
import Card from '../ui/Card.svelte';
import type { Snippet } from 'svelte';
import type { ChangeRepos, DeployMode, LocalEnvService, RepoCandidates, RepoTarget, RunbookEnv, StageAction, TargetRepo } from '@howlness/protocol';
import { MAX_CHANGE_REPOS } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Spinner from '../components/Spinner.svelte';
import RepoPicker from '../components/RepoPicker.svelte';
import { api } from '../api';
import { openExternal } from '../shell';
import { ChangeEnv, ChangePrs, KUBERNETES_MCP, draftRepoRunbook, type RunbookGate } from './codeState.svelte';
import EnvBar from './EnvBar.svelte';
import EnvLines from './EnvLines.svelte';
import EnvRunPopover from './EnvRunPopover.svelte';
import { envServiceLive, envServiceTip, envServiceUrl } from './envText';
import TextOverlay from './TextOverlay.svelte';
import K8sRunbookGate from './K8sRunbookGate.svelte';
import { ENV_LABEL, envRunControls, runbookGenerating } from './repoRunbook';
import PrLine from './PrLine.svelte';
import { fetchProposalRepoCandidates, fetchRepoCandidates, fetchRepos, onOpenSpecChanged, prepareRepos, saveChangeRepos, saveDeployMode, saveManualDeploy } from './openspec.svelte';
import { codeRepoName, groupEnv, prAttention, prEntryOf, shortEnvName, shortRepoNames, type EnvGroup } from './repoGroups';
import type { IconName } from '../icons';
import './parity-env.css';
import type { CodeFocus } from './codeFocus';
import { lastSeen, remember } from './lastSeen';
import { showsMarkDeployed } from './deployControl';
import DeployPopover from './DeployPopover.svelte';

/**
 * The Code row of the OpenSpec Overview (and of the hidden progress column), per repo: the change's branch,
 * then per repo its short name with VS Code and folder buttons (its checkout
 * for the change), any branch or checkout warning, an icon for uncommitted files,
 * its environment services (local and feature, `EnvLines`) and, only when there
 * is something to do, one line about its pull request (`PrLine`).
 *
 * The rows are the repos the change was given: the user picks them here (a
 * folder or a repo), or an agent keeps them up to date with the `openspec_repos`
 * tool (those rows say so). Auto-detection only suggests repos for the user to pick.
 * Once the proposal exists a change with no repos says so,
 * because its code stages cannot start. Create worktree makes the missing worktree
 * and "Add" puts back a howlness repo or folder that was removed. One repo of
 * its own (a plain OpenSpec root): this folder. The env-wide buttons and the
 * services of no repo (`EnvBar`) sit above the repos, in their own Env section,
 * with unmatched services shown only when the change has a code repo. The
 * `top` snippet (the Checks) is drawn above that: checks, env, code.
 */
let { scopeId, change, featureEnv = null, top, focus = null, hues = null, embedded = false, onPick = null, picked = false, mode = $bindable('local'), allEnvs = false, children, panel }: {
  scopeId: string; change: string; featureEnv?: StageAction | null; top?: Snippet; focus?: CodeFocus | null;
  /** Per repo name, the colour of its branch in the Change graph: its row carries the same spine there. */
  hues?: ReadonlyMap<string, string> | null;
  /**
   * The Change graph's Code section: its own header and Other services stay above the drawing, its create-worktree
   * controls move below it, its Add repos form opens right under the header, above it, and no environment switch or Start all sits in its header (each repo's lane box carries
   * both environments and their start and stop controls). `children` is the drawing and its picked-item panel.
   */
  embedded?: boolean;
  /** A repo's name picks its branch: the lane header of the Change graph uses it. */
  onPick?: (() => void) | null;
  picked?: boolean;
  /** The hidden progress column's environment switch; the graph shows both environments, so it ignores this. */
  mode?: 'local' | 'feature';
  /** The graph shows both environments at once: a focused repo's env rows list both instead of the picked mode's. */
  allEnvs?: boolean;
  /** In the graph view: the drawing, right under the Code header, and the picked item's panel, under the add-repo row. */
  children?: Snippet;
  panel?: Snippet;
} = $props();

/** Branches move and pull requests open outside the app: look again now and then. */
const POLL_MS = 15_000;

let repos = $state<ChangeRepos | null>(null);
let error = $state<string | null>(null);
let busy = $state<string | null>(null);
let adding = $state(false);
/** Which form the Add repos button opens on: a remote repo (the form's own Folder / Repo switch picks the other). */
let addKind = $state<'folder' | 'repo'>('repo');
/** The open picker's box: it scrolls into view when it opens. */
let addBox = $state<HTMLElement | null>(null);
/** What the proposal and REPOS.md name, merged, that the change does not have yet. */
type Suggestion = { name: string; target: RepoTarget; from: string[] };
let suggestions = $state<Suggestion[]>([]);
let unavailable = $state<Array<{ name: string; reason: string }>>([]);
/** Suggestions the user unticked: they stay listed but are not added with the rest. */
let skipped = $state<string[]>([]);
let suggestBusy = $state(false);
let suggestTick = $state(0);
let dismissed = $state<string[]>([]);
const dismissKey = (name: string) => `howlness.openspec.repo-suggest-dismissed.${scopeId}.${name}`;
let shown: string | null = null;

/** The Code section is locked until the proposal exists: what the change touches is not known before it. */
const locked = $derived(!!repos && !repos.hasProposal);

async function load(name: string): Promise<void> {
  try {
    const next = await fetchRepos(scopeId, name);
    if (name !== shown) return;
    repos = remember(`change-repos\n${scopeId}\n${name}`, next);
    error = null;
  } catch (failure) {
    if (name === shown) error = failure instanceof Error ? failure.message : String(failure);
  }
}

$effect(() => {
  const name = change;
  const id = scopeId;
  shown = name;
  repos = lastSeen<ChangeRepos>(`change-repos\n${id}\n${name}`);
  void load(name);
  const rest = keepFresh(POLL_MS, () => load(name));
  // A pull request or a CI result that changed while the window was away is read when it comes back.
  const back = () => { if (!document.hidden && store.tab === 'workspace') void load(name); };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === name) { void load(name); suggestTick += 1; } }, 300);
  return () => {
    if (shown === name) shown = null;
    rest();
    document.removeEventListener('visibilitychange', back);
    window.removeEventListener('focus', back);
    stop();
  };
});

const env = new ChangeEnv();
/** Local or K8s env: which environment's rows the Code section shows (remembered per change). */
const modeKey = (name: string) => `howlness.openspec.env-mode.${scopeId}.${name}`;
$effect(() => { mode = localStorage.getItem(modeKey(change)) === 'feature' ? 'feature' : 'local'; });
function pickMode(next: 'local' | 'feature') {
  mode = next;
  localStorage.setItem(modeKey(change), next);
}
/** The environment the Code section shows, as a runbook names it. */
const runbookEnv = $derived(mode === 'feature' ? 'k8s' : 'local');
/** What stops a K8s runbook draft from starting: shown in a dialog instead of the draft. */
let gate = $state<RunbookGate | null>(null);
/** The sparkle: a runbook of this environment that is not written yet is drafted with AI (K8s needs its stage and MCP first). */
async function generateRunbook(repo: string, worktree: string | null, which: RunbookEnv): Promise<void> {
  const status = env.env;
  if (!status) return;
  const blocked = await draftRepoRunbook({ scopeId, change, status, stageOn: !!featureEnv, repo, worktree, env: which });
  if (blocked) gate = blocked;
}
const prs = new ChangePrs();
$effect(() => env.attach(scopeId, change));
$effect(() => {
  // A lane's box is only the repo's line and its env rows: its pull-request comments belong to the lane's detail and the PR step.
  if (focus?.part === 'repo' && (focus.show === 'head' || focus.show === 'lane')) return;
  return prs.attach(scopeId, change);
});

/** Hidden until the Local env stage wrote something (or the K8s env stage is on for this folder). */
const envShown = $derived(!!env.env && (env.env.manifest || !!env.env.error || env.env.runbook || !!featureEnv));
/** The store's own repo when it is not one of the change's targets: its services and its PR go under "this folder". */
const STORE = '\u0000store';
const storeTarget = $derived.by((): TargetRepo | null => {
  if (!repos || repos.repos.some((target) => target.self) || !repos.store.repo) return null;
  return {
    name: STORE, self: false, source: 'change', scopeId: null, scopeLabel: null, host: repos.store.host, repo: repos.store.repo, dir: null,
    worktree: null, state: 'ready', current: repos.store.current, changed: 0, note: null, suggest: null, pr: repos.store.pr,
  };
});
const groups = $derived(groupEnv([...(repos?.repos ?? []), ...(storeTarget ? [storeTarget] : [])], envShown ? env.env!.services : [], envShown ? env.env!.links : []));
/** Per environment: how many services, and one dot for all of them (all running, some, none). */
const kinds = $derived.by(() => {
  const services = envShown ? env.env!.services : [];
  const of = (remote: boolean) => services.filter((service) => !!service.remote === remote);
  const health = (list: typeof services) => (list.length === 0 ? '' : list.every((s) => s.status === 'running') ? 'running' : list.some((s) => s.status === 'running' || s.status === 'unhealthy' || s.status === 'starting') ? 'unhealthy' : 'stopped');
  return { local: { count: of(false).length, health: health(of(false)) }, feature: { count: of(true).length, health: health(of(true)) } };
});
const storeGroup = $derived(groups.byRepo.get(STORE) ?? null);

/** The env facts the Code header's menu decides on. */
const envStatus = $derived(env.env);
const clusterLinks = $derived((envStatus?.links ?? []).filter((link) => link.type === 'configmap'));
const readable = $derived(clusterLinks.filter((link) => link.cluster?.approval && !link.cluster.blocked));
const featureWorking = $derived(!!featureEnv?.running);
const startAllShown = $derived(!!repos && !locked && !!envStatus?.canStartAll && mode !== 'feature');
/** The Code actions the header shows: the rare cluster jobs, only in the feature environment. Each is its own
 *  icon button in the header row, its tip naming what it does — no menu hides them behind a ⋯. */
type CodeAction = { key: string; tip: string; icon: IconName; disabled: boolean; run: () => void };
const codeActions = $derived.by((): CodeAction[] => {
  // In the graph both environments are on show, so the cluster jobs are offered whenever they apply, not by a mode.
  if (!repos || locked || (!embedded && mode !== 'feature')) return [];
  const out: CodeAction[] = [];
  if (clusterLinks.length > 0) {
    out.push({ key: 'read', tip: "Read the cluster's ConfigMap values", icon: 'rotate-cw', disabled: !!env.busy || featureWorking || readable.length === 0, run: () => void env.actCluster(readable, 'read') });
  }
  return out;
});

const entries = $derived(prs.prs?.prs ?? []);
const storeEntry = $derived(entries.find((entry) => entry.store) ?? null);
const storeShown = $derived(!!storeGroup || !!prAttention(repos?.store.pr ?? null, storeEntry));

/** Stores the repo's deploy mode ('push' or 'manual'); resolves false when the save failed. */
async function setDeployMode(target: TargetRepo, mode: DeployMode): Promise<boolean> {
  if (!repos || !target.target || !!busy) return false;
  busy = `deploy:${target.name}`;
  try {
    const next = await saveDeployMode(scopeId, change, target.target, mode);
    if (shown === change) repos = remember(`change-repos\n${scopeId}\n${change}`, next);
    return true;
  } catch (failure) {
    store.toast('error', `Deploy mode: ${failure instanceof Error ? failure.message : String(failure)}`);
    return false;
  } finally {
    busy = null;
  }
}

async function markDeployed(target: TargetRepo) {
  if (!repos || !target.target || !!busy) return;
  busy = `deployed:${target.name}`;
  try {
    const next = await saveManualDeploy(scopeId, change, target.target, true);
    if (shown === change) repos = remember(`change-repos\n${scopeId}\n${change}`, next);
    store.toast('info', `${nameOf(target)} marked as deployed for this push.`);
  } catch (failure) {
    store.toast('error', `Mark deployed: ${failure instanceof Error ? failure.message : String(failure)}`);
  } finally {
    busy = null;
  }
}

async function prepare(target: TargetRepo) {
  if (!repos || busy) return;
  busy = `prepare:${target.name}`;
  try {
    const result = await prepareRepos(scopeId, change, target.name);
    if (change === shown) repos = result.repos;
    const failed = result.results.filter((item) => item.action === 'failed');
    if (failed.length) store.toast('error', failed.map((item) => `${item.name}: ${item.note}`).join('\n'));
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}

/** The hover text of a repo's Create worktree button: what creating its worktree will do, one action per line. */
function prepareTip(target: TargetRepo, branch: string): string {
  const steps = target.prepareSteps ?? [];
  return steps.length ? steps.join('\n') : `Create the worktree of ${nameOf(target)} on ${branch} and check out the branch`;
}

async function add(target: TargetRepo) {
  if (!target.suggest || busy) return;
  // Adding it again is what re-adds the howlness folder or repo: the save below puts its scope back (a repo then clones).
  await save(selection(), target.name);
}

/** The targets this change works in now, as the panel can send them back. */
function selection(): RepoTarget[] {
  return (repos?.repos ?? []).flatMap((row) => (row.target ? [row.target] : []));
}

const targetKey = (target: RepoTarget) => (target.kind === 'repo'
  ? `repo:${target.host.toLowerCase()}/${target.repo.toLowerCase()}`
  : `folder:${target.path.toLowerCase()}`);

/** Every key the change's repos are known by: a picked folder also stands for its GitHub repo and its checkout. */
function haveKeys(): Set<string> {
  const keys = new Set<string>();
  for (const row of repos?.repos ?? []) {
    if (row.target) keys.add(targetKey(row.target));
    if (row.host && row.repo) keys.add(targetKey({ kind: 'repo', host: row.host, repo: row.repo }));
    if (row.dir) keys.add(targetKey({ kind: 'folder', path: row.dir }));
  }
  return keys;
}
$effect(() => { dismissed = JSON.parse(localStorage.getItem(dismissKey(change)) ?? '[]') as string[]; });

// Suggest repos from the proposal and from REPOS.md: both are read, merged, and what the change already has is left out.
$effect(() => {
  const name = change;
  const id = scopeId;
  void suggestTick;
  if (focus || !repos || repos.single || !repos.hasProposal) {
    suggestions = [];
    unavailable = [];
    return;
  }
  let current = true;
  suggestBusy = true;
  void Promise.allSettled([fetchProposalRepoCandidates(id, name), fetchRepoCandidates(id)]).then((results) => {
    if (!current) return;
    const merged = new Map<string, Suggestion>();
    const missing: Array<{ name: string; reason: string }> = [];
    results.forEach((result, index) => {
      if (result.status !== 'fulfilled') return;
      const from = index === 0 ? 'proposal.md' : 'REPOS.md';
      for (const { name: label, target } of result.value.candidates) {
        const key = targetKey(target);
        const known = merged.get(key);
        if (known) known.from.push(from);
        else merged.set(key, { name: label, target, from: [from] });
      }
      for (const item of result.value.unavailable) if (!missing.some((other) => other.name === item.name)) missing.push(item);
    });
    suggestions = [...merged.values()];
    unavailable = missing;
    suggestBusy = false;
  });
  return () => { current = false; suggestBusy = false; };
});

const newCandidates = $derived.by(() => {
  const existing = haveKeys();
  return suggestions.filter(({ target }) => !existing.has(targetKey(target)) && !dismissed.includes(targetKey(target)));
});

/** What sits below the graph in the graph view: suggestions, missing worktrees and warnings (the picker sits above it). */
const repoFootShown = $derived(!!repos && !locked && (
  !!repos.warning
  || (!repos.repos.some((target) => !target.self) && !repos.hasProposal)
  || (!repos.single && !adding && newCandidates.length > 0)
));
const pickedCandidates = $derived(newCandidates.filter(({ target }) => !skipped.includes(targetKey(target))));
const tooMany = $derived(selection().length + pickedCandidates.length > MAX_CHANGE_REPOS);

function dismissSuggestions(): void {
  dismissed = [...new Set([...dismissed, ...newCandidates.map(({ target }) => targetKey(target))])];
  localStorage.setItem(dismissKey(change), JSON.stringify(dismissed));
}

function openAdd(kind: 'folder' | 'repo'): void {
  addKind = kind;
  adding = true;
}

// The form opens above the graph, which can be scrolled out of sight: bring it into view.
$effect(() => {
  if (adding && addBox) addBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});

/** Replaces the change's repos (the engine adds any howlness repo or folder that is not there yet). */
async function save(next: RepoTarget[], busyKey = 'save'): Promise<boolean> {
  if (busy) return false;
  busy = busyKey;
  try {
    const result = await saveChangeRepos(scopeId, change, next);
    if (change === shown) repos = result;
    return true;
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
    return false;
  } finally {
    busy = null;
  }
}

/** Drops one target from the change (the repo itself stays as it is). */
async function remove(row: TargetRepo): Promise<void> {
  if (!row.target) return;
  const key = targetKey(row.target);
  await save(selection().filter((item) => targetKey(item) !== key), `remove:${row.name}`);
}

/** Adds one target when the picker asks for it (a folder or a repo). */
async function addTarget(target: RepoTarget): Promise<void> {
  await addTargets([target]);
}

/** Adds several targets in one save (the picker's ticked repos); the ones the change has already are skipped. */
async function addTargets(targets: RepoTarget[]): Promise<void> {
  const have = haveKeys();
  const fresh = targets.filter((target) => !have.has(targetKey(target)) && have.add(targetKey(target)));
  if (!fresh.length) return;
  if (selection().length + fresh.length > MAX_CHANGE_REPOS) throw new Error(`A change can have at most ${MAX_CHANGE_REPOS} repos.`);
  if (!(await save([...selection(), ...fresh], 'add'))) throw new Error('Could not add it to this change. Try again.');
}

function status(target: TargetRepo, branch: string): { text: string; cls: string } | null {
  switch (target.state) {
    case 'missing': return { text: 'no worktree yet', cls: 'warn' };
    case 'no-scope': return { text: 'not in howlness', cls: 'warn' };
    case 'error': return { text: target.note ?? 'not usable', cls: 'err' };
    default:
      if (target.current === branch) return null;
      return { text: target.current ? `on ${target.current}` : 'no branch', cls: target.self ? '' : 'warn' };
  }
}

function tooltip(target: TargetRepo, branch: string): string {
  const lines = [target.self ? `This folder is the code repo (${target.dir})` : `${target.repo ?? target.name}${target.scopeLabel ? ` · howlness: ${target.scopeLabel}` : ''}`];
  if (target.dir && !target.self) lines.push(`Checkout for this change: ${target.dir}`);
  else if (target.worktree && target.state === 'missing') lines.push(`Create worktree: ${target.worktree} on ${branch}`);
  if (target.note) lines.push(target.note);
  lines.push(target.self ? 'This folder is its own code repo: no pick needed' : target.agent ? 'Added by an agent (the openspec_repos tool); an agent may take it off again' : 'Picked by you for this change: only you remove it');
  return lines.join('\n');
}

/** The legacy tool's short names: the prefix every repo name shares is dropped (`widget-planning-ui` → `planning-ui`). */
const shortNames = $derived(shortRepoNames(repos?.repos ?? []));
const nameOf = (target: TargetRepo) => codeRepoName(target, shortNames);

async function open(target: TargetRepo, where: 'folder' | 'vscode') {
  try {
    await api.post(`/api/scopes/${scopeId}/openspec/changes/${encodeURIComponent(change)}/repos/open`, { scopeId: target.scopeId, name: target.name, target: where });
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  }
}
</script>

{#if !focus}{@render top?.()}{/if}

{#if focus?.part === 'repo'}
  {@render focused(focus)}
{:else}
<section class="os-code" class:os-code-graph={embedded} aria-label="Code">
  <div class="os-code-head">
    <span class="ws-row-label os-code-label">Code{#if featureWorking} <Spinner size={9} />{/if}</span>
    <!-- The graph's header has no environment switch and no Start all: each repo's lane box carries both environments
         and its own start and stop controls. The progress column keeps the switch, which picks the rows it lists. -->
    {#if envShown && !embedded}
      <Segmented size="sm" class="os-envtabs" label="Environment: where the services run" value={mode} onchange={pickMode} options={[
        { value: 'local' as const, label: 'Local env', icon: 'laptop', title: 'Services running on this machine', dot: kinds.local.health || undefined, count: kinds.local.count || undefined },
        { value: 'feature' as const, label: 'K8s env', icon: 'globe', title: 'The feature-branch deployment in the cluster', dot: kinds.feature.health || undefined, count: kinds.feature.count || undefined },
      ]} />
    {/if}
    <!-- The header's actions stay together: beside the environment switch when they fit, right-aligned on a second
         line in a narrow panel (never cut off). -->
    <span class="os-code-actions">
      {#if startAllShown && !embedded}
        <IconButton immediate quiet icon="play-all" label="Start every service in this environment" busy={env.busy === 'start:*'} disabled={!!env.busy} onclick={() => void env.start(null)} />
      {/if}
      {#if locked}
        <span class="os-code-lock" data-tip-immediate data-tip="Propose has not written the proposal yet"><Icon name="lock" size={12} /></span>
      {:else if repos && !repos.single && !adding}
        <!-- A word, not a bare +: adding repos is the main thing to do here. The form opens right under this header. -->
        <Button immediate size="sm" action="add" variant={repos.repos.some((target) => !target.self) ? 'default' : 'primary'} disabled={!!busy}
          title="Pick the repos or folders this change works in" onclick={() => openAdd('repo')}>Add repos</Button>
      {/if}
      <!-- The rare cluster jobs are buttons of their own, not entries behind a ⋯: each names what it does in its tip. -->
      {#each codeActions as action (action.key)}
        <IconButton immediate quiet icon={action.icon} label={action.tip} disabled={action.disabled} onclick={action.run} />
      {/each}
    </span>
  </div>
  {#if locked}
    <p class="ws-faint small os-code-locked" role="status">Locked until the proposal exists: Propose records the repos this change touches.</p>
  {:else}
  {#if envShown}
    <EnvBar {env} other={groups.other} showOther={!!repos?.repos.length} {featureEnv} mode={embedded ? null : mode} {shortNames} />
  {:else if env.error && !env.env}
    <EnvBar {env} other={groups.other} {featureEnv} mode={embedded ? null : mode} />
  {/if}
  <!-- The form opens right under the header (and the Env bar), above the graph or the repo list, never below it. -->
  {#if adding && repos && !repos.single}
    <div class="os-repo-add" bind:this={addBox}>{@render repoPicker()}</div>
  {/if}
{#if embedded}
  <!-- The graph view: the drawing (and the picked item's panel) between the Code header and the repo controls below it. -->
  {@render children?.()}
  {#if repos}
    {#if repoFootShown}
      <section class="os-repos os-repo-foot" aria-label="Repos">
        {#if storeShown && !repos.repos.some((target) => target.self)}
          <!-- The store folder's own repo when it is not the change's picked code repo: its env services (both
               environments, as the lanes show them) and its pull request, as OpenSpec progress listed under Repos. -->
          <div class="os-repo os-repo-store">{@render storeRow()}</div>
        {/if}
        {@render repoWarning()}
        {#if !repos.single && !adding}
          {@render suggestCard()}
        {/if}
      </section>
    {/if}
  {:else if error}
    <div class="os-banner err small" role="alert">Repos: {error}</div>
  {/if}
  {@render panel?.()}
{:else if repos}
  <section class="os-repos" aria-label="Repos">
    {@render repoWarning()}
    {#each focus ? [] : repos.repos as target (target.target ? targetKey(target.target) : target.name)}
      <div class="os-repo" data-state={target.state} style:--repo-hue={hues?.get(target.name) ?? null}>
        {@render repoHead(target)}
        {#if envShown}
          {@const group = groups.byRepo.get(target.name)}
          {#if group}<EnvLines {env} {group} {featureEnv} {mode} {shortNames} nameServices repo={target.repo ?? target.name} shown={nameOf(target)} />{/if}
        {/if}
        <PrLine pr={target.pr} entry={prEntryOf(target, entries)} {prs} label={nameOf(target)} countTriages />
      </div>
    {/each}
    {#if !repos.repos.some((target) => target.self)}
      {#if storeShown}
        <div class="os-repo os-repo-store">{@render storeRow()}</div>
      {/if}
    {/if}
    {#if !repos.single && !adding}
      {@render suggestCard()}
    {/if}
  </section>
{:else if error}
  <div class="os-banner err small" role="alert">Repos: {error}</div>
{/if}
{/if}
</section>

{/if}

<!-- Line 1 of a repo: its name and state, then its own actions (VS Code, folder, GitHub, runbook, remove). A lane box
     of the Change graph passes withRunbook = false: its runbook buttons sit on its Local env and K8s env rows. -->
<!-- The store folder's own repo: its line, its environment services and its pull request. -->
{#snippet storeRow()}
  <div class="os-repo-head" data-tip-immediate data-tip="This folder: the change's OpenSpec files">
    <span class="ws-env-repo-name">this folder</span>
    {#if env.env}
      <span class="ws-env-repo-actions">
        {@render runbookButton(repos!.store.repo ?? 'this folder', 'this folder', null, runbookEnv)}
      </span>
    {/if}
  </div>
  {#if storeGroup}<EnvLines {env} group={storeGroup} {featureEnv} mode={embedded ? null : mode} {shortNames} nameServices repo={repos!.store.repo ?? 'this folder'} shown="this folder" />{/if}
  <PrLine pr={repos!.store.pr} entry={storeEntry} {prs} label="this folder" />
{/snippet}

{#snippet repoHead(target: TargetRepo, withRunbook = true)}
  {@const mark = repos ? status(target, repos.branch) : null}
        <!-- Line 1 is the repo: its name and state, then its own actions. Its services get their own lines under it, so
             a repo with two of them no longer turns this line into a strip of glyphs. -->
        <div class="os-repo-head" data-tip-immediate data-tip={tooltip(target, repos!.branch)}>
          {#if onPick}
            <button type="button" class="ws-env-repo-name os-repo-pick" aria-pressed={picked} onclick={onPick}>{nameOf(target)}</button>
          {:else}
            <span class="ws-env-repo-name">{nameOf(target)}</span>
          {/if}{#if target.agent}<span class="os-repo-agent" data-tip-immediate data-tip="Added by an agent: it keeps this list in step with what the change needs">auto</span>{/if}
          {#if mark}<span class={`os-repo-state ${mark.cls}`}>{mark.text}</span>{/if}
          {#if target.changed > 0}
            {@const uncommitted = `${target.changed} uncommitted file${target.changed === 1 ? '' : 's'}`}
            <span class="os-repo-dirty" data-tip={uncommitted}><Icon name="circle-dot" size={11} label={uncommitted} /></span>
          {/if}
          {#if target.state === 'no-scope' && target.suggest}
            <Button immediate size="sm" disabled={!!busy} onclick={() => void add(target)} title={target.suggest.kind === 'folder' ? `Add ${target.suggest.path} as a folder` : `Add ${target.suggest.host}/${target.suggest.repo} (cloned on first use)`}>
              {#if busy === target.name}<Spinner size={10} />{:else}+{/if} Add
            </Button>
          {/if}
          <span class="ws-env-repo-actions">
            {#if target.state === 'missing'}
              <Button immediate size="sm" quiet class="os-repo-prepare" busy={busy === `prepare:${target.name}`} disabled={!!busy}
                aria-label={`Create worktree for ${nameOf(target)}`} title={prepareTip(target, repos!.branch)} onclick={() => void prepare(target)}>
                <span class="os-repo-prepare-label"><span>Create</span><span>worktree</span></span>
              </Button>
            {/if}
            <IconButton immediate quiet icon="open-vscode" label={`Open ${nameOf(target)} in VS Code`} disabled={!target.dir && !target.self} onclick={() => void open(target, 'vscode')} />
            <IconButton immediate quiet icon="open-explorer" label={`Open the folder of ${nameOf(target)}`} disabled={!target.dir && !target.self} onclick={() => void open(target, 'folder')} />
            {#if target.pr}
              <IconButton immediate quiet icon="github" label={`Open pull request #${target.pr.number} of ${nameOf(target)} on GitHub`} onclick={() => void openExternal(target.pr!.url)} />
            {/if}
            {#if target.target}
              <!-- One labelled control for all three deploy modes: unchosen (Deploy mode), automatic (Deploys on push)
                   and manual (Manual deploy). Its popovers offer the other mode and, in manual, the workflow GitHub
                   would dispatch. `name` is the row's real name for the API; `label` is the short name shown. -->
              <DeployPopover {scopeId} {change} {target} name={target.name} label={nameOf(target)} branch={repos?.branch ?? ''} disabled={!!busy}
                onMode={(mode) => setDeployMode(target, mode)} onDeployed={() => load(change)} />
              {#if showsMarkDeployed(target)}
                {@const markTip = `Mark ${nameOf(target)} as deployed after pushing its latest work; a newer push goes out of date again`}
                <!-- The label where the row has room for it; the same check button with its label as the tip in a narrow row. -->
                <Button immediate class="os-mark-wide" size="sm" icon="check" busy={busy === `deployed:${target.name}`} disabled={!!busy}
                  title={markTip} onclick={() => void markDeployed(target)}>Mark deployed</Button>
                <IconButton immediate quiet class="os-mark-narrow" icon="check" label={markTip} busy={busy === `deployed:${target.name}`} disabled={!!busy}
                  onclick={() => void markDeployed(target)} />
              {/if}
            {/if}
            {#if withRunbook && env.env}
              {@render runbookButton(target.repo ?? target.name, nameOf(target), target.dir ?? target.worktree, runbookEnv)}
            {/if}
            <!-- Destructive, so it sits apart from the actions above (see .os-repo-remove). -->
            {#if !target.self && !repos?.single}
              <IconButton immediate quiet class="os-repo-remove" action="remove" label={`Remove ${nameOf(target)} from this change's repos`} size="sm" busy={busy === `remove:${target.name}`} onclick={() => void remove(target)} />
            {/if}
          </span>
        </div>
{/snippet}

<!--
  One part of the Code section on its own, for the Change graph's step panel: a repo (its line, its env, its pull
  request), only its env, only its pull request line, or only some of its links (the line drawn between two branches).
-->
{#snippet focused(only: Extract<CodeFocus, { part: 'repo' }>)}
  {@const target = repos?.repos.find((item) => item.name === only.repo) ?? null}
  {#if !repos}
    {#if error}<div class="os-banner err small" role="alert">Repos: {error}</div>{:else}<Loading what="the repos" />{/if}
  {:else if !target}
    <p class="ws-faint small">{only.repo} is not one of this change's repos any more.</p>
  {:else}
    {@const group = envShown ? groups.byRepo.get(target.name) ?? null : null}
    {@const ownIds = new Set((group?.links ?? []).map((link) => link.id))}
    {@const picked = only.links ? (envShown ? env.env!.links : []).filter((link) => only.links!.includes(link.id)) : []}
    {@const shown = group && only.links ? { ...group, services: [], links: picked } : group}
    {@const incoming = new Set(picked.filter((link) => !ownIds.has(link.id)).map((link) => link.id))}
    {@const passive = new Set(only.passiveLinks ?? [])}
    <div class="os-repo os-repo-focus" data-state={target.state} style:--repo-hue={hues?.get(target.name) ?? null}>
      {#if only.show === 'head'}{@render repoHead(target)}{/if}
      {#if only.show === 'lane'}
        {@render repoHead(target, false)}
        {#if envShown}{@render laneEnv(target, group)}{/if}
      {/if}
      {#if only.show === 'env' || only.show === 'rest'}
        {#if shown && (shown.services.length || shown.links.length)}
          <EnvLines {env} group={shown} {featureEnv} mode={allEnvs ? null : mode} {shortNames} nameServices part={only.links ? 'links' : 'all'} repo={target.repo ?? target.name} shown={nameOf(target)} quiet={only.show === 'env'} targetsOnly={only.show === 'env'} {incoming} {passive} />
        {:else if only.show === 'env'}
          <p class="ws-faint small">{envShown ? 'No service or link of this repo in env.json.' : 'No environment yet: run Local env (in the Apply menu) to describe how this repo runs.'}</p>
        {/if}
      {/if}
      {#if only.show === 'pr' || only.show === 'rest'}
        <PrLine pr={target.pr} entry={prEntryOf(target, entries)} {prs} label={nameOf(target)} countTriages />
      {/if}
    </div>
  {/if}
{/snippet}

<!-- One runbook per repo and environment. Not written yet: a sparkle (with a dot) that drafts it with AI; written: the file. -->
{#snippet runbookButton(repo: string, shown: string, worktree: string | null, which: RunbookEnv, drafting = false)}
  {#if env.hasRunbook(repo, which)}
    <IconButton immediate quiet icon="file-text" busy={drafting} label={drafting ? `Drafting the ${ENV_LABEL[which]} runbook of ${shown}…` : `${ENV_LABEL[which]} runbook of ${shown}`} onclick={() => env.openRepoRunbook(repo, worktree, which)} />
  {:else}
    <IconButton immediate quiet class="os-runbook-missing" icon="sparkles" busy={drafting} label={drafting ? `Drafting the ${ENV_LABEL[which]} runbook of ${shown}…` : `No ${ENV_LABEL[which]} runbook of ${shown} yet: draft it with AI`} onclick={() => void generateRunbook(repo, worktree, which)}>
      {#if !drafting}<span class="os-runbook-dot" aria-hidden="true"></span>{/if}
    </IconButton>
  {/if}
{/snippet}

<!-- Both environments of a repo at once, in its Change graph lane box: the Local env services with their start and stop
     popovers and their runbook on the first row, the K8s env deployment with its runbook on the second. -->
{#snippet laneEnv(target: TargetRepo, group: EnvGroup | null)}
  {@const services = group?.services ?? []}
  {@const local = services.filter((service) => !service.remote)}
  {@const remote = services.filter((service) => service.remote)}
  {@const repo = target.repo ?? target.name}
  {@const worktree = target.dir ?? target.worktree}
  {@const shown = nameOf(target)}
  {@const sessions = store.app?.sessions ?? []}
  {@const localDrafting = runbookGenerating(sessions, { change, repo, name: shown, env: 'local' })}
  {@const k8sDrafting = runbookGenerating(sessions, { change, repo, name: shown, env: 'k8s' })}
  <!-- You cannot start a service the runbook has not defined: Start and Stop wait for the env's runbook, and for
       any draft of it in flight (its session is the sparkle's spinner). -->
  {@const localRuns = envRunControls(env.hasRunbook(repo, 'local'), localDrafting)}
  {@const start = localRuns ? local.filter((service) => !envServiceLive(service) && service.canStart) : []}
  {@const stop = localRuns ? local.filter((service) => (envServiceLive(service) && service.canStop) || !!service.stale) : []}
  <div class="os-repo-envs">
    <div class="os-repo-envrow" data-env="local">
      <span class="os-repo-envkind"><Icon name="laptop" size={11} />Local</span>
      {@render laneEnvSvcs(local)}
      <span class="os-repo-envctl">
        {@render runbookButton(repo, shown, worktree, 'local', localDrafting)}
        {#if start.length}
          <EnvRunPopover env={env} services={start} action="start" {shortNames} heading={`Local env · ${shown}`}
            busy={start.some((service) => env.busy === `start:${service.name}`)}
            label={start.length === 1 ? `Start ${shortEnvName(start[0]!.name, shortNames)} (Local env)` : `Start a Local env service of ${shown}`} />
        {/if}
        {#if stop.length}
          <EnvRunPopover env={env} services={stop} action="stop" {shortNames} heading={`Local env · ${shown}`}
            busy={stop.some((service) => env.busy === `stop:${service.name}`)}
            label={stop.length === 1 ? `Stop ${shortEnvName(stop[0]!.name, shortNames)} (Local env)` : `Stop a Local env service of ${shown}`} />
        {/if}
      </span>
    </div>
    <div class="os-repo-envrow" data-env="k8s">
      <span class="os-repo-envkind"><Icon name="globe" size={11} />K8s</span>
      {@render laneEnvSvcs(remote)}
      <span class="os-repo-envctl">
        {@render runbookButton(repo, shown, worktree, 'k8s', k8sDrafting)}
      </span>
    </div>
  </div>
{/snippet}

{#snippet laneEnvSvcs(list: LocalEnvService[])}
  {#if list.length}
    <span class="os-repo-envsvcs">
      {#each list as service (service.name)}
        {@const url = envServiceUrl(service)}
        {#if url}
          <!-- A running service is a link to its address: the whole item is the target, and the shell opens it. -->
          <a class="os-repo-envsvc os-repo-envsvc-link" href={url} target="_blank" rel="noreferrer" data-service={service.name}
            data-tip={envServiceTip(service)} aria-label={`Open ${shortEnvName(service.name, shortNames)} at ${url}`}
            onclick={(event) => { event.preventDefault(); void openExternal(url); }}>
            <span class={`os-env-dot ${service.status}`} aria-hidden="true"></span>
            <span class="os-repo-envsvc-name">{shortEnvName(service.name, shortNames)}</span>
            <Icon name="external-link" size={10} />
            {#if service.stale}<span class="os-env-stale">stale</span>{/if}
          </a>
        {:else}
          <span class="os-repo-envsvc" data-service={service.name} data-tip={envServiceTip(service)}>
            <span class={`os-env-dot ${service.status}`} aria-hidden="true"></span>
            <span class="os-repo-envsvc-name">{shortEnvName(service.name, shortNames)}</span>
            {#if service.stale}<span class="os-env-stale">stale</span>{/if}
          </span>
        {/if}
      {/each}
    </span>
  {:else}
    <span class="os-repo-envnone">none</span>
  {/if}
{/snippet}

<!-- The add-repo form (above the graph) is `repoPicker`; the Add repos button sits in the Code header. -->

{#snippet repoWarning()}
  {#if repos?.warning}
    <div class="os-repo-warning" role="status">
      <Icon name="triangle-alert" size={12} />
      <span>{repos.warning}</span>
    </div>
  {:else if repos && !repos.repos.some((target) => !target.self) && !repos.hasProposal}
    <EmptyState line>No code repo picked yet: Propose records the ones this change touches.</EmptyState>
  {/if}
{/snippet}

{#snippet repoPicker()}
  <RepoPicker
    submitLabel="Pick for this change"
    folderHint="The change works in this folder itself (no worktree), even when it is a git repo."
    onCancel={() => (adding = false)}
    initialKind={addKind}
    autofocus
    pickMany
    onAddMany={addTargets}
    isAdded={(item) => selection().some((target) => targetKey(target) === targetKey({ kind: 'repo', host: item.host, repo: item.repo }))}
    onAdd={addTarget} />
{/snippet}

<!-- The repos the proposal and REPOS.md name: add the ones the change does not have yet. -->
{#snippet suggestCard()}
  {#if newCandidates.length}
    <Card
      as="form"
      class="os-suggest"
      aria-label="Suggested repos"
      onsubmit={(event: SubmitEvent) => {
        event.preventDefault();
        if (pickedCandidates.length && !tooMany) void save([...selection(), ...pickedCandidates.map(({ target }) => target)], 'add-detected');
      }}>
      <fieldset class="os-repo-candidates" disabled={!!busy}>
        <legend class="ws-faint small">Suggested from the proposal and REPOS.md: add the repos this change touches.</legend>
        {#each newCandidates as { name, target, from } (targetKey(target))}
          {@const location = target.kind === 'folder' ? target.path : `${target.host}/${target.repo}`}
          <label class="os-repo-candidate">
            <input type="checkbox" checked={!skipped.includes(targetKey(target))}
              onchange={(event) => { const key = targetKey(target); skipped = event.currentTarget.checked ? skipped.filter((item) => item !== key) : [...skipped, key]; }} />
            <span>{name}<small data-tip-immediate data-tip={location}>{location} · {from.join(' + ')}</small></span>
          </label>
        {/each}
      </fieldset>
      {#each unavailable as { name, reason } (name)}
        <p class="ws-faint small os-repo-unavailable">{name}: {reason}.</p>
      {/each}
      {#if tooMany}<p class="os-repo-unavailable small" role="status">A change can have at most {MAX_CHANGE_REPOS} repos.</p>{/if}
      <div class="os-suggest-actions">
        <Button immediate type="submit" size="sm" variant="primary" disabled={!!busy || !pickedCandidates.length || tooMany} busy={busy === 'add-detected'}>Add selected repos</Button>
        <Button immediate size="sm" quiet disabled={!!busy} onclick={dismissSuggestions} title="Hide these suggestions for this change">Not now</Button>
      </div>
    </Card>
  {/if}
{/snippet}

{#if gate}
  <K8sRunbookGate repo={gate.repo} stageOn={gate.stageOn} mcpReady={gate.mcpReady}
    onStages={() => { gate = null; store.openSettingsTab('openspec'); }}
    onApp={() => { gate = null; store.openSettings('app', 'mcp', KUBERNETES_MCP); }}
    onClose={() => (gate = null)} />
{/if}

{#if env.doc}
  <TextOverlay title={env.doc.title} subtitle={env.doc.subtitle} text={env.doc.text} markdown={env.doc.markdown} loading={env.doc.loading} error={env.doc.error}
    edit={env.doc.runbook && env.doc.etag !== undefined ? { etag: env.doc.etag, save: env.saveRunbook, reload: env.reloadRunbook } : null}
    manifest={env.doc.runbook ? env.doc.manifest ?? null : null} onManifest={env.loadManifest} saveManifest={env.saveManifestDoc} onClose={() => (env.doc = null)}>
    {#snippet actions()}
      {#if env.doc?.repo && !env.doc.loading}
        <Button immediate size="sm" icon="sparkles" title="Opens a new session with a prompt to write this runbook: you edit it before it is sent" onclick={() => env.regenerateRunbook()}>Regenerate with AI</Button>
      {/if}
    {/snippet}
  </TextOverlay>
{/if}

{#if prs.error && !prs.prs}
  <div class="ws-faint small os-prs-error" data-tip-immediate data-tip={prs.error}>PR comments: {prs.error}</div>
{/if}

<style>
  /* "Not written yet": the sparkle carries a small accent dot, enough to notice without competing with the row. */
  :global(.os-runbook-missing) { position: relative; color: var(--accent); }
  .os-runbook-dot { position: absolute; top: 3px; right: 3px; width: 5px; height: 5px; border-radius: 50%; background: var(--accent); }
  .os-code-lock { display: inline-flex; align-items: center; color: var(--faint); }
  .os-code-locked { margin: 4px 0 0; }
  /* The suggestion card follows the width of the panel: long paths wrap, and the buttons share a line or stack. */
  :global(.os-suggest) { min-width: 0; max-width: 100%; box-sizing: border-box; overflow: hidden; }
  .os-suggest-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .os-suggest-actions :global(button) { flex: 1 1 auto; min-width: 0; max-width: 100%; white-space: normal; justify-content: center; }
  .os-repo-candidate input { flex: none; margin-top: 3px; }
  .os-repo-candidate small { white-space: normal; overflow-wrap: anywhere; }
  .os-repos { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; }
  .os-repo-warning { display: flex; align-items: flex-start; gap: 6px; padding: 5px 8px; border: 1px solid color-mix(in srgb, var(--primary) 50%, transparent); background: color-mix(in srgb, var(--primary) 12%, transparent); font-size: var(--type-hint); }
  .os-repo-warning span { flex: 1; min-width: 0; overflow-wrap: anywhere; }

  .os-repo-candidates { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; padding: 0; margin: 0 0 6px; border: 0; }
  .os-repo-candidates legend { margin-bottom: 6px; padding: 0; }
  .os-repo-candidate { display: flex; align-items: flex-start; gap: 6px; padding: 3px 0; color: var(--text); cursor: pointer; }
  .os-repo-candidate span, .os-repo-unavailable { min-width: 0; overflow-wrap: anywhere; }
  .os-repo-candidate small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .os-repo-agent { margin-left: 6px; padding: 0 4px; font-size: var(--type-micro); border: 1px solid var(--border); color: var(--muted); }
  /* A repo's row carries the colour of its branch in the Change graph when the panel gives one (hues), so the two read
     as the same repo; the progress column, which has no graph, keeps the neutral spine. */
  .os-repo { display: grid; gap: 1px; min-width: 0; padding-left: 6px; border-left: 2px solid var(--repo-hue, color-mix(in srgb, var(--stage-env) 35%, transparent)); }
  /* The repo's own line: its name never truncates — it wraps on its own line when the head is narrow, and the state,
     Create worktree and the actions wrap beside or under it instead of squeezing it out. The head is a query container so a narrow
     row drops the Mark deployed button's words for its check icon. */
  .os-repo-head { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px; min-width: 0; font-size: var(--type-hint); container-type: inline-size; container-name: repo-head; }
  .os-repo-head .ws-env-repo-name { flex: 0 1 auto; min-width: 0; max-width: 100%; white-space: normal; overflow: visible; overflow-wrap: anywhere; text-overflow: clip; }
  .os-repo-head > :global(.ws-env-repo-actions) { margin-left: auto; flex: 0 1 auto; flex-wrap: wrap; justify-content: flex-end; max-width: 100%; }
  .os-repo-head :global(.os-repo-prepare) { flex: none; }
  .os-repo-prepare-label { display: inline-flex; flex-direction: column; align-items: center; line-height: 0.9; white-space: nowrap; }
  .os-repo-head :global(.os-mark-narrow) { display: none; }
  @container repo-head (max-width: 430px) {
    .os-repo-head :global(.os-mark-wide) { display: none; }
    .os-repo-head :global(.os-mark-narrow) { display: inline-flex; }
  }
  .os-repo-pick { flex: 0 1 auto; min-width: 0; padding: 0; border: 0; background: transparent; font: inherit; line-height: inherit; text-align: left; cursor: pointer; }
  .os-repo-pick:hover { text-decoration: underline; }
  .os-repo-pick[aria-pressed="true"] { color: var(--primary-text); }
  /* Remove is destructive and its neighbours are used all the time: a wider gap keeps a slip of the hand harmless. */
  .os-repo-head :global(.os-repo-remove) { margin-left: 8px; }
  .os-repo-state { flex: none; max-width: 100%; min-width: 0; overflow-wrap: anywhere; color: var(--faint); }
  .os-repo-dirty { display: inline-flex; flex: none; color: var(--info); }
  /* The graph view's column inset rides on the Code parts (header, Other services, add-repo row), not on the drawing:
     the drawing spans the whole panel so it can scroll sideways on its own. */
  .os-code-graph > .os-code-head, .os-code-graph > .os-repo-foot, .os-code-graph > .os-repo-add { padding-left: 10px; padding-right: 10px; }
  .os-repo-add { min-width: 0; margin: 6px 0; }
  .os-code-graph :global(.os-env) { padding-left: 10px; padding-right: 10px; }
  .os-code-graph > :global(.os-banner) { margin-left: 10px; margin-right: 10px; }
  /* Both environments of a repo, inside its Change graph lane box: two quiet 24px rows under its line. */
  .os-repo-envs { display: grid; gap: 2px; min-width: 0; margin-top: 2px; }
  .os-repo-envrow { display: flex; align-items: center; gap: 6px; min-width: 0; height: 24px; }
  .os-repo-envkind { display: inline-flex; align-items: center; gap: 4px; flex: none; width: 44px; font-size: var(--type-micro); font-weight: 600; color: var(--faint); white-space: nowrap; }
  .os-repo-envrow[data-env='k8s'] .os-repo-envkind { color: var(--info); }
  .os-repo-envsvcs { display: flex; align-items: center; gap: 8px; flex: 1 1 auto; min-width: 0; overflow: hidden; }
  .os-repo-envsvc { display: inline-flex; align-items: center; gap: 4px; flex: 0 1 auto; min-width: 0; font-size: var(--type-hint); }
  .os-repo-envsvc-name { min-width: 3ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); color: var(--text); }
  .os-repo-envsvc .os-env-stale { flex: none; font-size: var(--type-micro); }
  .os-repo-envsvc-link { color: var(--faint); text-decoration: none; cursor: pointer; }
  .os-repo-envsvc-link :global(svg) { flex: none; }
  .os-repo-envsvc-link:hover, .os-repo-envsvc-link:focus-visible { color: var(--accent); }
  .os-repo-envsvc-link:hover .os-repo-envsvc-name, .os-repo-envsvc-link:focus-visible .os-repo-envsvc-name { color: var(--accent); text-decoration: underline; }
  .os-repo-envnone { flex: 1 1 auto; min-width: 0; font-size: var(--type-hint); color: var(--faint); }
  .os-repo-envctl { display: inline-flex; align-items: center; gap: 2px; flex: none; margin-left: auto; }
  /* The add-repo row under the graph sits on its own line, its button at the left; the picker and suggestions stretch below it. */
  .os-repo-addrow { display: flex; align-items: center; min-width: 0; }
  /* Services and links sit one step in from the repo's own line, so they read as its parts, not as more repos. */
  .os-repo :global(.os-repo-env) { padding-left: 10px; }
  .os-repo-state.warn { color: var(--warn); }
  .os-repo-state.err { color: var(--error); white-space: normal; }
  /* A two-option switch, not two loose labels: the track is outlined, the chosen side is filled and lit, the other is dim. */
  .os-code-head :global(.os-envtabs) { flex: none; margin-left: 6px; }
</style>
