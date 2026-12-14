<script lang="ts">
import Button from '../ui/Button.svelte';
import type { Snippet } from 'svelte';
import type { ChangeRepos, RepoTarget, StageAction, TargetRepo, WorkspaceRepos } from '@howlness/protocol';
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
import PrLine from './PrLine.svelte';
import { fetchRepos, fetchWorkspaceRepos, onOpenSpecChanged, prepareRepos, saveChangeRepos } from './openspec.svelte';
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
 * folder or a repo, from the workspace list or any other), or a stage session
 * records them with the `openspec_repos` tool. Nothing is parsed out of the
 * change's files. Once the proposal exists a change with no repos says so,
 * because its code stages cannot start. Prepare creates the missing worktrees
 * and "Add" puts back a howlness repo or folder that was removed. One repo of
 * its own (a plain OpenSpec root): this folder. The env-wide buttons and the
 * services of no repo (`EnvBar`) sit above the repos, in their own Env section,
 * and the `top` snippet (the Checks) is drawn above that: checks, env, code.
 */
let { scopeId, change, featureEnv = null, top }: { scopeId: string; change: string; featureEnv?: StageAction | null; top?: Snippet } = $props();

/** Branches move and pull requests open outside the app: look again now and then. */
const POLL_MS = 15_000;

let repos = $state<ChangeRepos | null>(null);
let error = $state<string | null>(null);
let busy = $state<string | null>(null);
/** The store's workspace repos, for the "use the workspace's repos" button (loaded on demand). */
let workspace = $state<WorkspaceRepos | null>(null);
let adding = $state(false);
let inheritNote = $state<string | null>(null);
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

/** Replaces the change's repos (the engine adds any howlness repo or folder that is not there yet). */
async function save(next: RepoTarget[], busyKey = 'save'): Promise<void> {
  if (busy) return;
  busy = busyKey;
  try {
    const result = await saveChangeRepos(scopeId, change, next);
    if (change === shown) repos = result;
    adding = false;
    inheritNote = null;
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}

/** Drops one target from the change (the workspace list and the repo itself stay as they are). */
async function remove(row: TargetRepo): Promise<void> {
  if (!row.target) return;
  const key = targetKey(row.target);
  await save(selection().filter((item) => targetKey(item) !== key), `remove:${row.name}`);
}

/** Adds one target when the picker asks for it (a folder or a repo the workspace list may not have). */
async function addTarget(target: RepoTarget): Promise<void> {
  if (selection().some((item) => targetKey(item) === targetKey(target))) {
    adding = false;
    return;
  }
  await save([...selection(), target], 'add');
}

/** The store's workspace repos this change does not use yet: one click adds them all. */
const missingFromWorkspace = $derived(workspace?.repos.filter((row) => !selection().some((item) => targetKey(item) === targetKey(row.target))) ?? []);

async function inherit(): Promise<void> {
  if (busy) return;
  if (!workspace) {
    try { workspace = await fetchWorkspaceRepos(scopeId); } catch (failure) { store.toast('error', failure instanceof Error ? failure.message : String(failure)); return; }
  }
  const extra = (workspace?.repos ?? []).filter((row) => !selection().some((item) => targetKey(item) === targetKey(row.target))).map((row) => row.target);
  if (!extra.length) {
    inheritNote = 'Every repo of the workspace is already picked.';
    return;
  }
  await save([...selection(), ...extra], 'inherit');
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
  lines.push(target.self ? 'This folder is its own code repo: no pick needed' : 'Picked for this change (the Code row, or the openspec_repos tool)');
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

{#if envShown}
  <EnvBar {env} other={groups.other} {featureEnv} {mode} {shortNames}>
    {#snippet tabs()}
      <div class="os-envtabs" role="tablist" aria-label="Environment">
        {#each [['local', 'Local'], ['feature', 'Feature env']] as [key, label] (key)}
          {@const k = kinds[key as 'local' | 'feature']}
          <button type="button" role="tab" class="os-envtab" class:on={mode === key} class:feature={key === 'feature'} aria-selected={mode === key} onclick={() => pickMode(key as 'local' | 'feature')}
            title={key === 'local' ? 'Services running on this machine' : 'The feature-branch deployment in the cluster'}>
            {#if k.health}<span class={`os-env-dot ${k.health}`} aria-hidden="true"></span>{/if}{label}{#if k.count}<span class="os-envtab-count">{k.count}</span>{/if}
          </button>
        {/each}
      </div>
    {/snippet}
  </EnvBar>
{:else if env.error && !env.env}
  <EnvBar {env} other={groups.other} {featureEnv} {mode} />
{/if}

<section class="os-code" aria-label="Code">
  <div class="ws-row-label os-code-label">Code</div>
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
          <span class="ws-env-repo-name">{nameOf(target)}</span>
          <span class="ws-env-repo-actions">
            <IconButton icon="open-vscode" label={`Open ${nameOf(target)} in VS Code`} disabled={!target.dir && !target.self} onclick={() => void open(target, 'vscode')} />
            <IconButton icon="open-explorer" label={`Open the folder of ${nameOf(target)}`} disabled={!target.dir && !target.self} onclick={() => void open(target, 'folder')} />
            {#if target.pr}
              <IconButton icon="github" label={`Open pull request #${target.pr.number} of ${nameOf(target)} on GitHub`} onclick={() => void openExternal(target.pr!.url)} />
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
          {#if group}<EnvLines {env} {group} {featureEnv} {mode} {shortNames} />{/if}
        {/if}
        <PrLine pr={target.pr} entry={prEntryOf(target, entries)} {prs} label={nameOf(target)} />
      </div>
    {/each}
    {#if !repos.repos.some((target) => target.self)}
      {#if storeShown}
        <div class="os-repo">
          <div class="ws-env-repo" title="This folder: the change's OpenSpec files"><span class="ws-env-repo-name">this folder</span></div>
          {#if storeGroup}<EnvLines {env} group={storeGroup} {featureEnv} {mode} {shortNames} />{/if}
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
        <div class="os-repo-actions">
          <Button size="sm" disabled={!!busy} onclick={() => (adding = true)}><Icon name="plus" size={12} />Add a repo or folder</Button>
          <Button size="sm" disabled={!!busy} title="Pick every repo the workspace is set up with that this change does not use yet" onclick={() => void inherit()}>
            {#if busy === 'inherit'}<Spinner size={11} />{:else}<Icon name="layers" size={12} />{/if}Use workspace repos{#if missingFromWorkspace.length}<span class="os-repo-count">{missingFromWorkspace.length}</span>{/if}
          </Button>
        </div>
      {/if}
      {#if inheritNote}<p class="ws-faint small">{inheritNote}</p>{/if}
    {/if}
  </section>
{:else if error}
  <div class="os-banner err small" role="alert">Repos: {error}</div>
{/if}
</section>

{#if prs.error && !prs.prs}
  <div class="ws-faint small os-prs-error" title={prs.error}>PR comments: {prs.error}</div>
{/if}

<style>
  .os-repos { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; }
  .os-repo-warning { display: flex; align-items: flex-start; gap: 6px; padding: 5px 8px; border: 1px solid rgba(217, 164, 65, 0.5); background: rgba(217, 164, 65, 0.12); font-size: 11px; }
  .os-repo-warning span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .os-repo-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .os-repo-count { margin-left: 4px; padding: 0 4px; font-size: 10px; border-radius: 999px; background: rgba(214, 196, 172, 0.15); color: var(--muted); }
  .os-repos .ws-env-head { min-width: 0; }
  .os-repo { display: grid; gap: 1px; min-width: 0; padding-left: 6px; border-left: 2px solid rgba(143, 184, 232, 0.35); }
  .os-repo-line { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11px; color: var(--faint); }
  .os-repo-state { min-width: 0; overflow-wrap: anywhere; }
  .os-repo-state.ok { color: var(--ok); }
  .os-repo-state.warn { color: var(--warn); }
  .os-repo-state.err { color: var(--error); white-space: normal; }
  .os-envtabs { display: flex; flex-wrap: wrap; gap: 2px; min-width: 0; padding: 2px; border: 1px solid var(--border-strong); background: rgba(0, 0, 0, 0.18); }
  .os-envtab { flex: 1 1 100px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 2px 8px; font: inherit; font-size: 11.5px; font-weight: 600; color: var(--muted); background: transparent; border: 1px solid transparent; cursor: pointer; }
  .os-envtab:hover { color: var(--text); }
  .os-envtab.on { color: var(--text); background: rgba(217, 164, 65, 0.16); border-color: rgba(217, 164, 65, 0.5); }
  .os-envtab.feature.on { background: rgba(127, 180, 255, 0.14); border-color: rgba(127, 180, 255, 0.5); }
  .os-envtab-count { min-width: 14px; padding: 0 4px; font-size: 10px; text-align: center; border-radius: 999px; background: rgba(214, 196, 172, 0.15); color: var(--muted); }
</style>
