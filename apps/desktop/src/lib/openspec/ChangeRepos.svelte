<script lang="ts">
import Button from '../ui/Button.svelte';
import Card from '../ui/Card.svelte';
import type { Snippet } from 'svelte';
import type { ChangeRepos, RepoCandidates, RepoTarget, StageAction, TargetRepo } from '@howlness/protocol';
import { MAX_CHANGE_REPOS } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Spinner from '../components/Spinner.svelte';
import RepoPicker from '../components/RepoPicker.svelte';
import { api } from '../api';
import { openExternal } from '../shell';
import { ChangeEnv, ChangePrs } from './codeState.svelte';
import EnvBar from './EnvBar.svelte';
import EnvLines from './EnvLines.svelte';
import TextOverlay from './TextOverlay.svelte';
import Popover from '../ui/Popover.svelte';
import Menu from '../ui/Menu.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import PrLine from './PrLine.svelte';
import { fetchProposalRepoCandidates, fetchRepoCandidates, fetchRepos, onOpenSpecChanged, prepareRepos, saveChangeRepos } from './openspec.svelte';
import { groupEnv, prAttention, prEntryOf, shortRepoNames } from './repoGroups';
import './parity-env.css';
import { lastSeen, remember } from './lastSeen';

/**
 * The Code row of the OpenSpec progress column, per repo: the change's branch,
 * then per repo its short name with VS Code and folder buttons (its checkout
 * for the change) and its pull request, a line saying where that checkout
 * stands (on the branch, no worktree yet, not a howlness repo or folder), its
 * environment services (local and feature, `EnvLines`) and, only when there
 * is something to do, one line about its pull request (`PrLine`).
 *
 * The rows are the repos the change was given: the user picks them here (a
 * folder or a repo), or an agent keeps them up to date with the `openspec_repos`
 * tool (those rows say so). Auto-detection only suggests repos for the user to pick.
 * Once the proposal exists a change with no repos says so,
 * because its code stages cannot start. Prepare creates the missing worktrees
 * and "Add" puts back a howlness repo or folder that was removed. One repo of
 * its own (a plain OpenSpec root): this folder. The env-wide buttons and the
 * services of no repo (`EnvBar`) sit above the repos, in their own Env section,
 * with unmatched services shown only when the change has a code repo. The
 * `top` snippet (the Checks) is drawn above that: checks, env, code.
 */
let { scopeId, change, featureEnv = null, top }: { scopeId: string; change: string; featureEnv?: StageAction | null; top?: Snippet } = $props();

/** Branches move and pull requests open outside the app: look again now and then. */
const POLL_MS = 15_000;

let repos = $state<ChangeRepos | null>(null);
let error = $state<string | null>(null);
let busy = $state<string | null>(null);
let adding = $state(false);
const sources = ['proposal.md', 'REPOS.md'] as const;
type DetectionSource = typeof sources[number];
let detecting = $state<DetectionSource | null>(null);
let detection = $state<RepoCandidates | null>(null);
let detectionError = $state<string | null>(null);
let checked = $state<string[]>([]);
let codeMenu = $state(false);
let shown: string | null = null;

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
  const timer = setInterval(() => { if (!document.hidden && store.tab === 'workspace') void load(name); }, POLL_MS);
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === name) void load(name); }, 300);
  return () => {
    if (shown === name) shown = null;
    clearInterval(timer);
    stop();
  };
});

const env = new ChangeEnv();
/** Local or Feature env: which environment's rows the Code section shows (remembered per change). */
const modeKey = (name: string) => `howlness.openspec.env-mode.${scopeId}.${name}`;
let mode = $state<'local' | 'feature'>('local');
$effect(() => { mode = localStorage.getItem(modeKey(change)) === 'feature' ? 'feature' : 'local'; });
function pickMode(next: 'local' | 'feature') {
  mode = next;
  localStorage.setItem(modeKey(change), next);
}
const prs = new ChangePrs();
$effect(() => env.attach(scopeId, change));
$effect(() => prs.attach(scopeId, change));

/** Hidden until the Local env stage wrote something (or the Feature env stage is on for this folder). */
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
const remoteServices = $derived((envStatus?.services ?? []).filter((service) => service.remote).length > 0);
const clusterLinks = $derived((envStatus?.links ?? []).filter((link) => link.type === 'configmap'));
const unchecked = $derived(clusterLinks.filter((link) => !link.hasCheck));
const featureWorking = $derived(!!featureEnv?.running);
const codeMenuShown = $derived(!!repos && (!repos.single
  || (!!envStatus?.canStartAll && mode !== 'feature')
  || (!!featureEnv && mode === 'feature')
  || (clusterLinks.length > 0 && mode === 'feature')));

/** Read the cluster settings: the app runs the check scripts itself; the links without one are read by a session. */
function readCluster() {
  if (unchecked.length > 0) void env.session('refresh', { kind: 'refresh' });
  else void env.act('check', { action: 'check' });
}

function openPair() {
  const services = envStatus?.services ?? [];
  if (services.length < 2) return;
  env.pair = { from: services[0]!.name, to: services[1]!.name, note: '' };
}
const entries = $derived(prs.prs?.prs ?? []);
const storeEntry = $derived(entries.find((entry) => entry.store) ?? null);
const storeShown = $derived(!!storeGroup || !!prAttention(repos?.store.pr ?? null, storeEntry));

async function prepare() {
  if (!repos || busy) return;
  busy = 'prepare';
  try {
    const result = await prepareRepos(scopeId, change);
    if (change === shown) repos = result.repos;
    const failed = result.results.filter((item) => item.action === 'failed');
    if (failed.length) store.toast('error', failed.map((item) => `${item.name}: ${item.note}`).join('\n'));
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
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
const newCandidates = $derived.by(() => {
  const existing = new Set(selection().map(targetKey));
  return (detection?.candidates ?? []).filter(({ target }) => !existing.has(targetKey(target)));
});
const pickedCandidates = $derived(newCandidates.filter(({ target }) => checked.includes(targetKey(target))));
const tooMany = $derived(selection().length + pickedCandidates.length > MAX_CHANGE_REPOS);

function closeDetection(): void {
  detecting = null;
}

async function toggleDetection(source: DetectionSource): Promise<void> {
  if (busy) return;
  if (detecting === source) {
    closeDetection();
    return;
  }
  detecting = source;
  detection = null;
  detectionError = null;
  checked = [];
  busy = 'detect';
  try {
    detection = await (source === 'proposal.md' ? fetchProposalRepoCandidates(scopeId, change) : fetchRepoCandidates(scopeId));
  } catch (failure) {
    detectionError = failure instanceof Error ? failure.message : String(failure);
  } finally {
    busy = null;
  }
}

/** Replaces the change's repos (the engine adds any howlness repo or folder that is not there yet). */
async function save(next: RepoTarget[], busyKey = 'save'): Promise<void> {
  if (busy) return;
  busy = busyKey;
  try {
    const result = await saveChangeRepos(scopeId, change, next);
    if (change === shown) repos = result;
    adding = false;
    if (busyKey === 'add-detected') detecting = null;
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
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
  if (selection().some((item) => targetKey(item) === targetKey(target))) {
    adding = false;
    return;
  }
  await save([...selection(), target], 'add');
}

function status(target: TargetRepo, branch: string): { text: string; cls: string } {
  switch (target.state) {
    case 'missing': return { text: 'no worktree yet', cls: 'warn' };
    case 'no-scope': return { text: 'not in howlness', cls: 'warn' };
    case 'error': return { text: target.note ?? 'not usable', cls: 'err' };
    default: {
      const dirty = target.changed ? ` · ${target.changed} uncommitted` : '';
      if (target.current === branch) return { text: `on the branch${dirty}`, cls: 'ok' };
      return { text: `${target.current ? `on ${target.current}` : 'no branch'}${dirty}`, cls: target.self ? '' : 'warn' };
    }
  }
}

function tooltip(target: TargetRepo, branch: string): string {
  const lines = [target.self ? `This folder is the code repo (${target.dir})` : `${target.repo ?? target.name}${target.scopeLabel ? ` · howlness: ${target.scopeLabel}` : ''}`];
  if (target.dir && !target.self) lines.push(`Checkout for this change: ${target.dir}`);
  else if (target.worktree && target.state === 'missing') lines.push(`Prepare creates ${target.worktree} on ${branch}`);
  if (target.note) lines.push(target.note);
  lines.push(target.self ? 'This folder is its own code repo: no pick needed' : target.agent ? 'Added by an agent (the openspec_repos tool); an agent may take it off again' : 'Picked by you for this change: only you remove it');
  return lines.join('\n');
}

/** MAI's short names: the prefix every repo name shares is dropped (`equipment-planning-ui` → `planning-ui`). */
const shortNames = $derived(shortRepoNames(repos?.repos ?? []));
const nameOf = (target: TargetRepo) => {
  if (target.self) return 'this folder';
  const last = (target.repo ?? target.name).split('/').pop() ?? target.name;
  return shortNames.get(last) ?? last;
};

async function open(target: TargetRepo, where: 'folder' | 'vscode') {
  try {
    await api.post(`/api/scopes/${scopeId}/openspec/changes/${encodeURIComponent(change)}/repos/open`, { scopeId: target.scopeId, name: target.name, target: where });
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  }
}
</script>

{@render top?.()}

<section class="os-code" aria-label="Code">
  <div class="os-code-head">
    <span class="ws-row-label os-code-label">Code{#if featureWorking} <Spinner size={9} />{/if}</span>
    {#if envShown}
      <div class="os-envtabs" role="tablist" aria-label="Environment">
        {#each [['local', 'Local'], ['feature', 'Feature env']] as [key, label] (key)}
          {@const k = kinds[key as 'local' | 'feature']}
          <button type="button" role="tab" class="os-envtab" class:on={mode === key} class:feature={key === 'feature'} aria-selected={mode === key} onclick={() => pickMode(key as 'local' | 'feature')}
            title={key === 'local' ? 'Services running on this machine' : 'The feature-branch deployment in the cluster'}>
            {#if k.health}<span class={`os-env-dot ${k.health}`} aria-hidden="true"></span>{/if}{label}{#if k.count}<span class="os-envtab-count">{k.count}</span>{/if}
          </button>
        {/each}
      </div>
    {/if}
    <span class="grow"></span>
    {#if repos && !repos.single}
      <IconButton quiet icon="plus" size="sm" label="Add a repo or folder" disabled={!!busy} onclick={() => { detecting = null; adding = true; }} />
    {/if}
    {#if codeMenuShown}
      <Popover label="Code actions" align="end" bind:open={codeMenu}>
        {#snippet trigger({ open, toggle })}
          <IconButton quiet icon="more" size="sm" label="More Code actions" expanded={open} onclick={toggle} />
        {/snippet}
        <Menu>
          {#if repos && !repos.single}
            {#each sources as source (source)}
              <MenuItem disabled={!!busy} onclick={() => { codeMenu = false; void toggleDetection(source); }}><Icon name="file-text" size={14} />Auto-detect from {source}</MenuItem>
            {/each}
          {/if}
          {#if envStatus?.canStartAll && mode !== 'feature'}
            <MenuItem disabled={!!env.busy} title="Run env.json's start command (it skips what already runs)" onclick={() => { codeMenu = false; void env.start(null); }}><Icon name="play" size={14} />Start all services</MenuItem>
          {/if}
          {#if featureEnv && envStatus?.manifest && envStatus.services.length >= 2}
            <MenuItem disabled={!!env.busy || featureWorking} title="A Feature env session makes one service call another (local or in the cluster) and records the link in env.json" onclick={() => { codeMenu = false; openPair(); }}><Icon name="link-2" size={14} />Link services…</MenuItem>
          {/if}
          {#if featureEnv && mode === 'feature'}
            <MenuItem disabled={!!env.busy || featureWorking} title="A Feature env session finds this change's deployment in the cluster (it only reads) and describes it in env.json" onclick={() => { codeMenu = false; void env.session('find', { kind: 'find' }); }}><Icon name="search" size={14} />{remoteServices ? 'Find again' : 'Find deployment'}</MenuItem>
          {/if}
          {#if clusterLinks.length > 0 && mode === 'feature'}
            <MenuItem disabled={!!env.busy || (unchecked.length > 0 && (featureWorking || !featureEnv))} title={unchecked.length === 0
                ? 'Read the cluster links now (read-only, without a session): the ConfigMap and the value the running pods have'
                : 'A Feature env session reads the cluster settings that have no check script, and writes a check script for each'} onclick={() => { codeMenu = false; readCluster(); }}><Icon name="rotate-cw" size={14} />Read cluster</MenuItem>
          {/if}
        </Menu>
      </Popover>
    {/if}
  </div>
  {#if envShown}
    <EnvBar {env} other={groups.other} showOther={!!repos?.repos.length} {featureEnv} {mode} {shortNames} />
  {:else if env.error && !env.env}
    <EnvBar {env} other={groups.other} {featureEnv} {mode} />
  {/if}
{#if repos}
  <section class="os-repos" aria-label="Repos">
    {#if repos.warning}
      <div class="os-repo-warning" role="status">
        <Icon name="triangle-alert" size={12} />
        <span>{repos.warning}</span>
      </div>
    {:else if !repos.repos.some((target) => !target.self) && !repos.hasProposal}
      <p class="ws-faint small">No code repo picked yet: Propose records the ones this change touches.</p>
    {/if}
    {#if repos.missing > 0}
    <div class="ws-env-head">
        <button type="button" class="ws-action-bubble ws-tool-bubble" disabled={!!busy} onclick={() => void prepare()}
          title={`Create the change's worktree${repos.missing === 1 ? '' : 's'} on ${repos.branch} (the repos' own checkouts are left alone)`}>
          {#if busy === 'prepare'}<Spinner size={10} />{:else}⚙{/if} Prepare {repos.missing} repo{repos.missing === 1 ? '' : 's'}
        </button>
    </div>
    {/if}
    {#each repos.repos as target (target.target ? targetKey(target.target) : target.name)}
      {@const mark = status(target, repos.branch)}
      <div class="os-repo" data-state={target.state}>
        <div class="ws-env-repo" title={tooltip(target, repos.branch)}>
          <span class="ws-env-repo-name">{nameOf(target)}</span>{#if target.agent}<span class="os-repo-agent" title="Added by an agent: it keeps this list in step with what the change needs">auto</span>{/if}
          {#if envShown}
            {@const group = groups.byRepo.get(target.name)}
            {#if group}<EnvLines {env} {group} {featureEnv} {mode} {shortNames} part="services" />{/if}
          {/if}
          <span class="ws-env-repo-actions">
            <IconButton icon="open-vscode" label={`Open ${nameOf(target)} in VS Code`} disabled={!target.dir && !target.self} onclick={() => void open(target, 'vscode')} />
            <IconButton icon="open-explorer" label={`Open the folder of ${nameOf(target)}`} disabled={!target.dir && !target.self} onclick={() => void open(target, 'folder')} />
            {#if target.pr}
              <IconButton icon="github" label={`Open pull request #${target.pr.number} of ${nameOf(target)} on GitHub`} onclick={() => void openExternal(target.pr!.url)} />
            {/if}
            {#if env.env}
              <IconButton icon="file-text" label={`Runbook of ${nameOf(target)}`} onclick={() => env.openRepoRunbook(target.repo ?? target.name, target.dir ?? target.worktree)} />
            {/if}
            {#if !target.self && !repos?.single}
              <IconButton icon="trash" label={`Remove ${nameOf(target)} from this change's repos`} size="sm" busy={busy === `remove:${target.name}`} onclick={() => void remove(target)} />
            {/if}
          </span>
        </div>
        <div class="os-repo-line" title={tooltip(target, repos.branch)}>
          <span class={`os-repo-state ${mark.cls}`}>{mark.text}</span>
          {#if target.state === 'no-scope' && target.suggest}
            <Button size="sm" disabled={!!busy} onclick={() => void add(target)} title={target.suggest.kind === 'folder' ? `Add ${target.suggest.path} as a folder` : `Add ${target.suggest.host}/${target.suggest.repo} (cloned on first use)`}>
              {#if busy === target.name}<Spinner size={10} />{:else}+{/if} Add
            </Button>
          {/if}
        </div>
        {#if envShown}
          {@const group = groups.byRepo.get(target.name)}
          {#if group}<EnvLines {env} {group} {featureEnv} {mode} {shortNames} part="links" />{/if}
        {/if}
        <PrLine pr={target.pr} entry={prEntryOf(target, entries)} {prs} label={nameOf(target)} />
      </div>
    {/each}
    {#if !repos.repos.some((target) => target.self)}
      {#if storeShown}
        <div class="os-repo">
          <div class="ws-env-repo" title="This folder: the change's OpenSpec files">
            <span class="ws-env-repo-name">this folder</span>
            {#if storeGroup}<EnvLines {env} group={storeGroup} {featureEnv} {mode} {shortNames} part="services" />{/if}
            {#if env.env}
              <span class="ws-env-repo-actions">
                <IconButton icon="file-text" label="Runbook of this folder" onclick={() => env.openRepoRunbook(repos!.store.repo ?? 'this folder', null)} />
              </span>
            {/if}
          </div>
          {#if storeGroup}<EnvLines {env} group={storeGroup} {featureEnv} {mode} {shortNames} part="links" />{/if}
          <PrLine pr={repos.store.pr} entry={storeEntry} {prs} label="this folder" />
        </div>
      {/if}
    {/if}
    {#if !repos.single}
      {#if adding}
        <RepoPicker
          submitLabel="Pick for this change"
          folderHint="The change works in this folder itself (no worktree), even when it is a git repo."
          onCancel={() => (adding = false)}
          onAdd={addTarget} />
      {:else}
        <!-- Adding and auto-detecting are the Code header's + and ⋯ menu. -->
        {#if detecting}
          <Card
            as="form"
            aria-label={`Repositories from ${detecting}`}
            onkeydown={(event: KeyboardEvent) => {
              if (event.key !== 'Escape' || busy) return;
              event.stopPropagation();
              closeDetection();
            }}
            onsubmit={(event: SubmitEvent) => {
              event.preventDefault();
              if (pickedCandidates.length && !tooMany) void save([...selection(), ...pickedCandidates.map(({ target }) => target)], 'add-detected');
            }}>
            {#if busy === 'detect'}
              <p class="ws-faint small" role="status">Reading {detecting}…</p>
            {:else if detectionError}
              <p class="os-banner err small" role="alert">{detectionError}</p>
            {:else if detection}
              {#if newCandidates.length}
                <fieldset class="os-repo-candidates" disabled={!!busy}>
                  <legend class="ws-faint small">Pick the repos this change touches.</legend>
                  {#each newCandidates as { name, target } (targetKey(target))}
                    {@const location = target.kind === 'folder' ? target.path : `${target.host}/${target.repo}`}
                    <label class="os-repo-candidate">
                      <input type="checkbox" bind:group={checked} value={targetKey(target)} />
                      <span>{name}<small title={location}>{location}</small></span>
                    </label>
                  {/each}
                </fieldset>
              {:else}
                <p class="ws-faint small" role="status">{detection.note ?? (detection.candidates.length ? 'All available repos are already picked.' : 'No available repos to pick.')}</p>
              {/if}
              {#each detection.unavailable as { name, reason } (name)}
                <p class="ws-faint small os-repo-unavailable">{name}: {reason}.</p>
              {/each}
              {#if newCandidates.length}
                {#if tooMany}<p class="os-repo-unavailable small" role="status">A change can have at most {MAX_CHANGE_REPOS} repos.</p>{/if}
                <Button type="submit" size="sm" variant="primary" disabled={!!busy || !pickedCandidates.length || tooMany} busy={busy === 'add-detected'}>Add selected repos</Button>
              {/if}
            {/if}
          </Card>
        {/if}
      {/if}
    {/if}
  </section>
{:else if error}
  <div class="os-banner err small" role="alert">Repos: {error}</div>
{/if}
</section>

{#if env.doc}
  <TextOverlay title={env.doc.title} subtitle={env.doc.subtitle} text={env.doc.text} markdown={env.doc.markdown} loading={env.doc.loading} error={env.doc.error}
    edit={env.doc.runbook && env.doc.etag !== undefined ? { etag: env.doc.etag, save: env.saveRunbook, reload: env.reloadRunbook } : null} onClose={() => (env.doc = null)}>
    {#snippet actions()}
      {#if env.doc?.repo && !env.doc.loading}
        <Button size="sm" icon="sparkles" title="Opens a new session with a prompt to write this runbook: you edit it before it is sent" onclick={() => env.regenerateRunbook()}>Regenerate with AI</Button>
      {/if}
    {/snippet}
  </TextOverlay>
{/if}

{#if prs.error && !prs.prs}
  <div class="ws-faint small os-prs-error" title={prs.error}>PR comments: {prs.error}</div>
{/if}

<style>
  .os-repos { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; }
  .os-repo-warning { display: flex; align-items: flex-start; gap: 6px; padding: 5px 8px; border: 1px solid rgba(217, 164, 65, 0.5); background: rgba(217, 164, 65, 0.12); font-size: 11px; }
  .os-repo-warning span { flex: 1; min-width: 0; overflow-wrap: anywhere; }

  .os-repo-candidates { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; padding: 0; margin: 0 0 6px; border: 0; }
  .os-repo-candidates legend { margin-bottom: 6px; padding: 0; }
  .os-repo-candidate { display: flex; align-items: flex-start; gap: 6px; padding: 3px 0; color: var(--text); cursor: pointer; }
  .os-repo-candidate span, .os-repo-unavailable { min-width: 0; overflow-wrap: anywhere; }
  .os-repo-candidate small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .os-repo-agent { margin-left: 6px; padding: 0 4px; font-size: 10px; border: 1px solid var(--border); color: var(--muted); }
  .os-repos .ws-env-head { min-width: 0; }
  .os-repo :global(.ws-env-repo) { flex-wrap: nowrap; }
  .os-repo :global(.ws-env-repo > .os-svc-inline) { flex: 1 1 auto; min-width: 0; margin-left: 6px; font-weight: 400; color: var(--muted); }
  .os-repo :global(.ws-env-repo > .ws-env-repo-actions) { margin-left: auto; }
  .os-repo { display: grid; gap: 1px; min-width: 0; padding-left: 6px; border-left: 2px solid rgba(143, 184, 232, 0.35); }
  .os-repo-line { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11px; color: var(--faint); }
  .os-repo-state { min-width: 0; overflow-wrap: anywhere; }
  .os-repo-state.ok { color: var(--ok); }
  .os-repo-state.warn { color: var(--warn); }
  .os-repo-state.err { color: var(--error); white-space: normal; }
  .os-envtabs { display: flex; flex-wrap: nowrap; gap: 2px; min-width: 0; flex: none; margin-left: 6px; }
  .os-envtab { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 1px 8px; font: inherit; font-size: 11.5px; font-weight: 600; color: var(--muted); background: transparent; border: 0; cursor: pointer; }
  .os-envtab:hover { color: var(--text); }
  .os-envtab.on { color: var(--text); background: rgba(214, 196, 172, 0.14); }
  .os-envtab.feature.on { background: rgba(127, 180, 255, 0.14); }
  .os-envtab-count { min-width: 14px; padding: 0 4px; font-size: 10px; text-align: center; border-radius: 999px; background: rgba(214, 196, 172, 0.15); color: var(--muted); }
</style>
