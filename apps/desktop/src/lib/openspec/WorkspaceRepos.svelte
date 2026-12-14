<script lang="ts">
import type { RepoTarget, WorkspaceRepos } from '@howlness/protocol';
import { untrack } from 'svelte';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import RepoPicker from '../components/RepoPicker.svelte';
import { fetchReposMdSuggestions, fetchWorkspaceRepos, onOpenSpecChanged, saveWorkspaceRepos } from './openspec.svelte';
import { lastSeen, remember } from './lastSeen';

/**
 * The store's code repos (the setup step of an OpenSpec workspace): the list of
 * repos and folders its changes may target. A plain OpenSpec root is its own
 * code repo, so it has nothing here.
 *
 * The list is the user's, never a guess: each entry is a howlness repo or folder,
 * added and removed here. While an entry is not usable (its folder is gone, the
 * repo is not added any more, the clone failed) the panel keeps warning, because
 * a change that picks it cannot work there. Each change then picks the entries it
 * touches (see ChangeRepos); `compact` is the copy beside the change, where the
 * warning shows and the list folds away.
 */
let { scopeId, compact = false }: { scopeId: string; compact?: boolean } = $props();

/** A clone lands on its own: look again now and then while something is not usable. */
const POLL_MS = 4000;

let data = $state<WorkspaceRepos | null>(null);
let error = $state<string | null>(null);
let busy = $state<string | null>(null);
let adding = $state(false);
let prefillNote = $state<string | null>(null);
/** The rows are folded away beside the change until the warning needs them. */
let open = $state(untrack(() => !compact));

const empty = $derived(!!data && !data.single && data.repos.length === 0);
const broken = $derived((data?.repos ?? []).filter((row) => row.state !== 'ready'));
const warning = $derived.by(() => {
  if (!data || data.single) return null;
  if (empty) return 'No code repos are set up for this OpenSpec workspace: every change picks the ones it touches from this list.';
  if (broken.length) {
    const names = broken.map((row) => row.name).join(', ');
    return `${broken.length === 1 ? 'This repo is' : 'These repos are'} not set up: ${names}. A change that targets ${broken.length === 1 ? 'it' : 'them'} cannot work there yet.`;
  }
  return null;
});

async function load(): Promise<void> {
  try {
    const next = await fetchWorkspaceRepos(scopeId);
    data = remember(`workspace-repos\n${scopeId}`, next);
    error = null;
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
  }
}

$effect(() => {
  const id = scopeId;
  data = lastSeen<WorkspaceRepos>(`workspace-repos\n${id}`);
  adding = false;
  prefillNote = null;
  void load();
  const timer = setInterval(() => { if (!document.hidden && data && data.unset > 0) void load(); }, POLL_MS);
  const stop = onOpenSpecChanged(id, () => void load(), 300);
  return () => { clearInterval(timer); stop(); };
});

// A store that has nothing set up opens the setup, so the first thing the user sees is how to fix it.
$effect(() => {
  if (empty) open = true;
});

function targets(): RepoTarget[] {
  return (data?.repos ?? []).map((row) => row.target);
}

async function save(repos: RepoTarget[], why: string): Promise<void> {
  if (busy) return;
  busy = why;
  try {
    data = await saveWorkspaceRepos(scopeId, repos);
    error = null;
    prefillNote = null;
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}

async function add(target: RepoTarget): Promise<void> {
  const current = targets();
  const same = current.some((item) => keyOf(item) === keyOf(target));
  if (same) {
    adding = false;
    return;
  }
  await save([...current, target], 'add');
  adding = false;
}

const keyOf = (target: RepoTarget) => (target.kind === 'repo'
  ? `repo:${target.host.toLowerCase()}/${target.repo.toLowerCase()}`
  : `folder:${pathKey(target.path)}`);
/** Windows paths differ in case between the picker, REPOS.md and what was saved: compare them as one. */
const pathKey = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

async function remove(row: WorkspaceRepos['repos'][number]): Promise<void> {
  const key = keyOf(row.target);
  const next = targets().filter((item) => keyOf(item) !== key);
  await save(next, `remove:${row.scopeId}`);
}

/** The one-time prefill: what REPOS.md lists, added to what is already set up. */
async function prefill(): Promise<void> {
  if (busy) return;
  busy = 'prefill';
  try {
    const result = await fetchReposMdSuggestions(scopeId);
    const current = targets();
    const seen = new Set(current.map(keyOf));
    const extra = result.repos.filter((item) => !seen.has(keyOf(item)));
    if (!extra.length) {
      const parts = ['REPOS.md adds nothing new.'];
      if (result.unresolved.length) parts.push(`Without a local path or a remote: ${result.unresolved.join(', ')}.`);
      if (result.missing.length) parts.push(`Not on this machine: ${result.missing.join(', ')}.`);
      prefillNote = result.note ? `${parts.join(' ')} ${result.note}` : parts.join(' ');
      return;
    }
    data = await saveWorkspaceRepos(scopeId, [...current, ...extra]);
    const parts = [`Added ${extra.length} from REPOS.md.`];
    if (result.unresolved.length) parts.push(`Without a local path or a remote: ${result.unresolved.join(', ')}: add those by hand.`);
    if (result.missing.length) parts.push(`Not on this machine: ${result.missing.join(', ')}.`);
    if (result.note) parts.push(result.note);
    prefillNote = parts.join(' ');
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}

const removeLabel = (name: string) => `Remove ${name} from this workspace's code repos (the repo or folder itself stays)`;
</script>

{#if data?.single}
  {#if !compact}
    <section class="os-setup" aria-label="Code repos">
      <div class="ws-row-label">Code repos</div>
      <p class="ws-faint small">This folder is its own code repo (openspec/ lives in it), so its changes work here: there is nothing to set up.</p>
    </section>
  {/if}
{:else if error && !data}
  <section class="os-setup" aria-label="Code repos">
    <div class="os-banner err small" role="alert">Code repos: {error}</div>
  </section>
{:else}
  <section class="os-setup" aria-label="Code repos">
    {#if compact}<div class="ws-row-label">Code repos</div>{/if}
    {#if warning}
      <div class="os-setup-warning" role="status" data-empty={empty}>
        <Icon name="triangle-alert" size={13} />
        <span class="os-setup-warning-text">{warning}</span>
        {#if !open}
          <Button size="sm" onclick={() => (open = true)}>{empty ? 'Set up' : 'Fix'}</Button>
        {/if}
      </div>
    {/if}
    {#if data && !warning && compact}
      <button type="button" class="os-setup-summary" aria-expanded={open} onclick={() => (open = !open)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} />
        {data.repos.length} code repo{data.repos.length === 1 ? '' : 's'}: {(data.repos ?? []).map((row) => row.name).join(', ')}
      </button>
    {/if}
    {#if open && data}
      {#if data.repos.length}
        <ul class="os-setup-list" aria-label="Code repos of this workspace">
          {#each data.repos as row (row.scopeId)}
            <li class="os-setup-row" data-state={row.state}>
              <span class="os-setup-row-main">
                <span class="os-setup-name">{row.name}</span>
                <span class="os-setup-target" title={row.target.kind === 'repo' ? `${row.target.host}/${row.target.repo}${row.path ? ` · ${row.path}` : ''}` : (row.path ?? row.target.path)}>
                  {row.target.kind === 'repo' ? `${row.target.host}/${row.target.repo}` : row.target.path}
                </span>
                {#if row.state !== 'ready'}
                  <span class="os-setup-state {row.state === 'error' ? 'err' : 'warn'}" title={row.note ?? row.state}>
                    {#if row.cloning}<Spinner size={10} />{/if}{row.state === 'missing' ? (row.cloning ? 'cloning…' : 'not set up') : 'error'}
                  </span>
                {/if}
              </span>
              {#if row.state !== 'ready' && !row.cloning}
                <Button size="sm" disabled={!!busy} title="Add this repo or folder to howlness again, so a change can work in it" onclick={() => void save(targets(), `fix:${row.scopeId}`)}>
                  {#if busy === `fix:${row.scopeId}`}<Spinner size={11} />{/if}Set up
                </Button>
              {/if}
              <IconButton icon="trash" label={removeLabel(row.name)} size="sm" busy={busy === `remove:${row.scopeId}`} onclick={() => void remove(row)} />
            </li>
            {#if row.state !== 'ready' && row.note}<li class="os-setup-why ws-faint small">{row.note}</li>{/if}
          {/each}
        </ul>
      {:else}
        <p class="ws-faint small">No repo yet. Add the ones this store's changes work in; each change then picks the ones it touches.</p>
      {/if}
      {#if adding}
        <RepoPicker
          submitLabel="Add repo"
          folderHint="Changes work in this folder itself (no worktree), even when it is a git repo."
          onCancel={() => (adding = false)}
          onAdd={add} />
      {:else}
        <div class="os-setup-actions">
          <Button size="sm" disabled={!!busy} onclick={() => (adding = true)}><Icon name="plus" size={12} />Add a repo or folder</Button>
          <Button size="sm" disabled={!!busy} title="Read REPOS.md once and add the repos it names (paths and remotes); nothing else is ever read" onclick={() => void prefill()}>
            {#if busy === 'prefill'}<Spinner size={11} />{:else}<Icon name="file-text" size={12} />{/if}Use REPOS.md
          </Button>
        </div>
      {/if}
      {#if prefillNote}<p class="ws-faint small">{prefillNote}</p>{/if}
    {/if}
  </section>
{/if}

<style>
  .os-setup { display: grid; gap: 6px; min-width: 0; }
  .os-setup-warning { display: flex; align-items: flex-start; gap: 6px; padding: 6px 8px; border: 1px solid rgba(217, 164, 65, 0.5); background: rgba(217, 164, 65, 0.12); color: var(--text); font-size: 11.5px; }
  .os-setup-warning[data-empty='true'] { border-color: rgba(217, 164, 65, 0.7); }
  .os-setup-warning-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .os-setup-summary { display: inline-flex; align-items: center; gap: 5px; padding: 0; font: inherit; font-size: 11px; color: var(--faint); background: none; border: 0; cursor: pointer; text-align: left; }
  .os-setup-summary:hover { color: var(--text); }
  .os-setup-list { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
  .os-setup-row { display: flex; align-items: center; gap: 6px; min-width: 0; padding-left: 6px; border-left: 2px solid rgba(143, 184, 232, 0.35); }
  .os-setup-row[data-state='error'] { border-left-color: var(--error); }
  .os-setup-row[data-state='missing'] { border-left-color: var(--warn); }
  .os-setup-row-main { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; min-width: 0; flex: 1; font-size: 11.5px; }
  .os-setup-name { font-weight: 600; color: var(--text); }
  .os-setup-target { min-width: 0; font-size: 10.5px; color: var(--faint); overflow-wrap: anywhere; }
  .os-setup-why { padding-left: 8px; overflow-wrap: anywhere; }
  .os-setup-state { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; }
  .os-setup-state.warn { color: var(--warn); }
  .os-setup-state.err { color: var(--error); }
  .os-setup-actions { display: flex; flex-wrap: wrap; gap: 6px; }
</style>
