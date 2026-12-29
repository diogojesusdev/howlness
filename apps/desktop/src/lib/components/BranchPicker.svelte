<script lang="ts">
import SearchField from '../ui/SearchField.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
/**
 * The branch of a workspace's own checkout, always shown in full. Clicking it opens a list with a free-text filter;
 * picking a branch switches the checkout to it. When git refuses (uncommitted changes, a branch held by another
 * worktree…) the engine starts a session to sort it out with the user, and that session is opened.
 */
import type { BranchOption, ChangeSummary, CheckoutResult } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import { changesByBranch } from '../openspec/changePick';
import { selectBranch } from '../openspec/branchSelect';
import { fetchOverview } from '../openspec/openspec.svelte';
import { progressView } from '../openspec/progress.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import { floating } from '../ui/floating';

let {
  scopeId,
  branch,
  onchanged,
  onOpenSession,
  changes = null,
  folderBranch = null,
}: {
  scopeId: string;
  /** The branch to show: the one of the change on screen in an OpenSpec folder, else the checkout's. */
  branch: string | null;
  /** The checkout moved (or the attempt started a session): refresh what is shown. */
  onchanged?: () => void;
  onOpenSession?: (id: string) => void;
  /** An OpenSpec folder's open changes (null elsewhere): the branch is how the active change is picked (ADR-0082). */
  changes?: ChangeSummary[] | null;
  /** The folder's own checkout branch, when `changes` is given. */
  folderBranch?: string | null;
} = $props();

const openspec = $derived(changes !== null);

let open = $state(false);
let branches = $state<BranchOption[] | null>(null);
let loadError = $state<string | null>(null);
let query = $state('');
let active = $state(0);
let switching = $state<string | null>(null);
let rootEl = $state<HTMLSpanElement | null>(null);
let popEl = $state<HTMLDivElement | null>(null);
let searchEl = $state<HTMLInputElement | null>(null);

const listId = `hz-branches-${Math.random().toString(36).slice(2, 9)}`;
const label = $derived(branch ?? 'detached');
/** The open changes known per branch: the folder's own and the ones in their own checkout. Other branches are not read. */
const known = $derived(openspec ? changesByBranch(changes, folderBranch) : {});
/** Every branch of the list, and the branches of changes in their own checkout, which the folder's list may not carry. */
const options = $derived.by(() => {
  const all = branches ?? [];
  if (!openspec) return all;
  const names = new Set(all.map((item) => item.name));
  const extra = Object.keys(known).filter((name) => !names.has(name)).map((name) => ({ name, current: false, remoteOnly: false }));
  return [...all, ...extra];
});
const isCurrent = (item: BranchOption) => (openspec ? item.name === branch : item.current);
const shown = $derived.by(() => {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = options;
  return terms.length ? all.filter((item) => terms.every((term) => item.name.toLowerCase().includes(term))) : all;
});
const activeIndex = $derived(Math.min(active, Math.max(0, shown.length - 1)));
const changeHint = (name: string) => {
  const list = known[name];
  return list?.length ? (list.length === 1 ? list[0]! : `${list.length} changes`) : '';
};

async function openList() {
  if (open || switching) return;
  open = true;
  query = '';
  active = 0;
  loadError = null;
  try {
    const data = await api.get<{ branches: BranchOption[] }>(`/api/scopes/${encodeURIComponent(scopeId)}/git/branches`);
    branches = data.branches;
    const index = options.findIndex(isCurrent);
    active = index < 0 ? 0 : index;
  } catch (error) {
    loadError = error instanceof Error ? error.message : String(error);
  }
}

function close() {
  open = false;
  query = '';
}

async function checkout(name: string): Promise<CheckoutResult> {
  return api.post<CheckoutResult>(`/api/scopes/${encodeURIComponent(scopeId)}/git/checkout`, { branch: name });
}

async function pick(item: BranchOption) {
  if (isCurrent(item) || switching) return;
  switching = item.name;
  close();
  try {
    if (openspec) {
      await selectBranch(item.name, {
        scopeId,
        folderBranch,
        changes: changes ?? [],
        checkout,
        choose: (change) => progressView.choose(scopeId, change),
        clear: () => progressView.clear(scopeId),
        setSwitching: (name) => { progressView.switching[scopeId] = name; },
        refresh: async () => {
          api.invalidateReads(`/api/scopes/${encodeURIComponent(scopeId)}/`);
          await fetchOverview(scopeId);
          store.refreshOpenSpec(scopeId);
          // Let the views take the fresh read before the "switching" state ends.
          await new Promise((resolve) => setTimeout(resolve, 30));
        },
        toast: (kind, text) => store.toast(kind, text),
        openSession: (id) => onOpenSession?.(id),
      });
      api.invalidateReads(`/api/scopes/${encodeURIComponent(scopeId)}/git`);
    } else {
      const result = await checkout(item.name);
      api.invalidateReads(`/api/scopes/${encodeURIComponent(scopeId)}/git`);
      if (result.ok) {
        store.toast('info', `Switched to ${result.branch}.`);
      } else {
        store.toast('error', `Could not switch to ${item.name}: ${result.error.split('\n')[0].replace(/[:.]+$/, '')}. A session is working on it with you.`);
        onOpenSession?.(result.session.id);
      }
    }
    onchanged?.();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    switching = null;
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close();
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    active = Math.min(activeIndex + 1, Math.max(0, shown.length - 1));
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    active = Math.max(activeIndex - 1, 0);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const item = shown[activeIndex];
    if (item) void pick(item);
  }
}

$effect(() => {
  if (!open) return;
  searchEl?.focus({ preventScroll: true });
  const onPointerDown = (event: PointerEvent) => {
    const target = event.target;
    if (target instanceof Node && (rootEl?.contains(target) || popEl?.contains(target))) return;
    close();
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  return () => document.removeEventListener('pointerdown', onPointerDown, true);
});

$effect(() => {
  if (!open || shown.length === 0) return;
  popEl?.querySelectorAll<HTMLElement>('[data-branch]')[activeIndex]?.scrollIntoView({ block: 'nearest' });
});
</script>

<span class="hz-picker" bind:this={rootEl}>
  <button
    type="button"
    class="hl-chip hz-branch hz-branch-trigger"
    class:open
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-label={`Current branch: ${label}. Change branch`}
    title={`Current branch: ${label}. Click to switch branch.`}
    onclick={() => (open ? close() : void openList())}
  >
    <Icon name="git-branch" size={12} /><span class="hz-branch-text">{label}</span>
    {#if switching}<Spinner size={11} />{:else}<Icon name="chevron-down" size={11} />{/if}
  </button>

  {#if open}
    <div class="hz-branch-pop" bind:this={popEl} use:floating={{ maxHeight: 360 }}>
      <SearchField
        bind:el={searchEl}
        bind:value={query}
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        noun="branches"
        class="hz-branch-search"
        oninput={() => (active = 0)}
        onkeydown={onKeydown}
      />
      <div class="hz-branch-list" id={listId} role="listbox" aria-label="Branches">
        {#if loadError}
          <p class="hz-branch-empty" role="alert">{loadError}</p>
        {:else if branches === null}
          <Loading what="the branches" />
        {:else}
          {#each shown as item, index (item.name)}
            {@const hint = changeHint(item.name)}
            <button
              type="button"
              class="hz-branch-option"
              class:active={index === activeIndex}
              class:current={isCurrent(item)}
              role="option"
              aria-selected={isCurrent(item)}
              tabindex="-1"
              data-branch
              title={isCurrent(item) ? `${item.name} (shown)` : `Switch to ${item.name}`}
              onmouseenter={() => (active = index)}
              onclick={() => void pick(item)}
            >
              <span class="hz-branch-check" aria-hidden="true">{#if isCurrent(item)}<Icon name="check" size={12} />{/if}</span>
              <span class="hz-branch-name">{item.name}</span>
              {#if hint}<span class="hz-branch-hint hz-branch-change" data-tip={known[item.name]?.join(', ')}>{hint}</span>{:else if item.remoteOnly}<span class="hz-branch-hint">remote</span>{/if}
            </button>
          {/each}
          {#if shown.length === 0}
            <EmptyState line>{query.trim() ? 'No branch matches.' : 'No branches.'}</EmptyState>
          {/if}
        {/if}
      </div>
    </div>
  {/if}
</span>

<style>
  .hz-picker { display: inline-flex; position: relative; max-width: 100%; min-width: 0; }
  .hz-branch-trigger { cursor: pointer; font: inherit; max-width: 100%; border-color: transparent; }
  /* Borderless at rest, like the rest of the workspace header: a quiet fill on hover and while its list is open, and
     the box only for keyboard focus. */
  .hz-branch-trigger:hover, .hz-branch-trigger.open { border-color: transparent; background: color-mix(in srgb, var(--text-bright) 8%, transparent); color: var(--text); }
  .hz-branch-trigger.open { background: color-mix(in srgb, var(--text-bright) 10%, transparent); }
  .hz-branch-trigger:focus-visible { outline: none; border-color: var(--border-strong); }
  .hz-branch-text { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .hz-branch-pop {
    z-index: 900;
    display: flex;
    flex-direction: column;
    min-width: 280px;
    max-width: min(560px, calc(100vw - 16px));
    background: var(--surface-panel);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-pop);
    overflow: hidden;
  }
  :global(.hz-branch-search.hl-search) { border-width: 0 0 1px; }
  .hz-branch-list { flex: 1; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; padding: 2px 0; }
  .hz-branch-option {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    width: 100%;
    padding: 6px 10px;
    border: 0;
    background: transparent;
    color: var(--text);
    font: var(--type-code) var(--mono);
    text-align: left;
    cursor: pointer;
  }
  .hz-branch-option.active { background: color-mix(in srgb, var(--primary) 16%, transparent); }
  .hz-branch-option.current .hz-branch-name { color: var(--accent); }
  .hz-branch-check { flex: none; width: 13px; display: inline-flex; align-items: center; color: var(--primary); }
  .hz-branch-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .hz-branch-hint { flex: none; margin-left: auto; padding-left: 8px; color: var(--faint); font: var(--type-micro) var(--sans); }
  .hz-branch-change { flex: 0 1 auto; min-width: 0; max-width: 24ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .hz-branch-empty { margin: 0; padding: 8px 10px; color: var(--muted); font-size: var(--type-hint); }
</style>
