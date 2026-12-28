<script lang="ts">
import SearchField from '../ui/SearchField.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
/**
 * The OpenSpec change the workspace shows, in its top bar next to the branch picker. Clicking it opens a list of the
 * workspace's active and archived changes with a free-text filter. Picking a change switches the OpenSpec view to it,
 * and for an active change checks out its branch when the checkout is on another one (the same checkout the branch
 * picker runs; when git refuses, or the branch does not exist, that sort-it-out session opens). An archived change
 * switches the view only and never touches the checkout. A saved pick whose change is not in the list (it lives on
 * another branch) stays saved and the trigger reads "Waiting for <change>".
 */
import type { ChangeSummary, CheckoutResult } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import { floating } from '../ui/floating';
import { fetchRepos } from '../openspec/openspec.svelte';
import { progressView } from '../openspec/progress.svelte';
import { changeView } from '../openspec/changePick';
import { changeStateText, changeSubtitle, filterChanges, pickChange, type ChangePickerApi } from '../openspec/changePicker';
import { needsByChange } from '../openspec/needs';
import StateMark from './StateMark.svelte';

let {
  scopeId,
  changes,
  archived = [],
  current,
  onchanged,
  onOpenSession,
}: {
  scopeId: string;
  /** The workspace's active changes, or null until its overview has been read. */
  changes: ChangeSummary[] | null;
  /** Its archived changes, listed after the active ones with an `archived` hint. */
  archived?: ChangeSummary[];
  /** The change id the OpenSpec views show (the picked one, else the fallback). */
  current: string | null;
  /** The checkout moved (or the attempt started a session): refresh what is shown. */
  onchanged?: () => void;
  onOpenSession?: (id: string) => void;
} = $props();

let open = $state(false);
let query = $state('');
let active = $state(0);
let switching = $state(false);
let rootEl = $state<HTMLSpanElement | null>(null);
let popEl = $state<HTMLDivElement | null>(null);
let searchEl = $state<HTMLInputElement | null>(null);

const listId = `hz-changes-${Math.random().toString(36).slice(2, 9)}`;
/** The saved pick whose change is not in the checked-out branch (yet): the trigger says it waits for it. */
const waiting = $derived(changeView(progressView.pick(scopeId), changes, archived).waiting);
const label = $derived.by(() => {
  if (waiting) return `Waiting for ${waiting}`;
  if (!current) return 'No change';
  return (changes ?? []).find((item) => item.id === current)?.name
    ?? archived.find((item) => item.id === current)?.name
    ?? current;
});
const all = $derived.by(() => [...(changes ?? []), ...archived]);
const shown = $derived(filterChanges(all, query));
/** The changes with a session that waits for the user: their row says so. */
const needs = $derived(open ? needsByChange(store.sessionIndex.all, scopeId, store.sessionIndex) : new Map<string, number>());
const activeIndex = $derived(Math.min(active, Math.max(0, shown.length - 1)));

function openList() {
  if (open || switching) return;
  open = true;
  query = '';
  const index = all.findIndex((item) => item.id === current);
  active = index < 0 ? 0 : index;
}

function close() {
  open = false;
  query = '';
}

const pickerApi: ChangePickerApi = {
  choose: (id, change) => progressView.choose(id, change),
  branchOf: async (id, change) => {
    const endpoint = `/api/scopes/${encodeURIComponent(id)}/openspec/changes/${encodeURIComponent(change)}/repos`;
    api.invalidateReads(endpoint);
    const repos = await fetchRepos(id, change);
    return { branch: repos.branch, current: repos.store.current };
  },
  checkout: (id, branch) => api.post<CheckoutResult>(`/api/scopes/${encodeURIComponent(id)}/git/checkout`, { branch, startSessionOnInvalid: true }),
};

async function pick(item: ChangeSummary) {
  if (switching) return;
  close();
  const readsBranch = !item.archived && item.id !== current;
  if (readsBranch) switching = true;
  try {
    const outcome = await pickChange(scopeId, item, current, pickerApi);
    if (outcome.kind === 'switched') {
      store.toast('info', `Switched to ${outcome.branch}.`);
      onchanged?.();
    } else if (outcome.kind === 'refused') {
      store.toast('error', `Could not switch to ${outcome.branch}: ${outcome.error.split('\n')[0].replace(/[:.]+$/, '')}. A session is working on it with you.`);
      onOpenSession?.(outcome.sessionId);
      onchanged?.();
    } else if (outcome.kind === 'failed') {
      store.toast('error', outcome.error);
    }
  } finally {
    switching = false;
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
  popEl?.querySelectorAll<HTMLElement>('[data-change]')[activeIndex]?.scrollIntoView({ block: 'nearest' });
});
</script>

<span class="hz-change-picker" bind:this={rootEl}>
  <button
    type="button"
    class="hl-chip hz-change-trigger"
    class:open
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-label={waiting ? `${label}. Pick another change` : `Current OpenSpec change: ${label}. Pick another change`}
    data-tip={open ? undefined : waiting ? `${label}: it is not in the checked-out branch yet. Click to pick another change.` : `Current OpenSpec change: ${label}. Click to switch change.`}
    onclick={() => (open ? close() : openList())}
  >
    <Icon name="file-text" size={12} /><span class="hz-change-text">{label}</span>
    {#if switching}<Spinner size={11} />{:else}<Icon name="chevron-down" size={11} />{/if}
  </button>

  {#if open}
    <div class="hz-change-pop" bind:this={popEl} use:floating={{ maxHeight: 360 }}>
      <SearchField
        bind:el={searchEl}
        bind:value={query}
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        noun="changes"
        class="hz-change-search"
        oninput={() => (active = 0)}
        onkeydown={onKeydown}
      />
      <div class="hz-change-list" id={listId} role="listbox" aria-label="OpenSpec changes">
        {#if changes === null}
          <Loading what="the changes" />
        {:else}
          {#each shown as item, index (item.id)}
            <button
              type="button"
              class="hz-change-option"
              class:active={index === activeIndex}
              class:current={item.id === current}
              role="option"
              aria-selected={item.id === current}
              tabindex="-1"
              data-change
              onmouseenter={() => (active = index)}
              onclick={() => void pick(item)}
            >
              <span class="hz-change-check" aria-hidden="true">{#if item.id === current}<Icon name="check" size={12} />{/if}</span>
              <span class="hz-change-name">{item.name}</span>
              <span class="hz-change-title">{changeSubtitle(item)}</span>
              {#if needs.has(item.name)}<StateMark state="needs" />{/if}
              <span class="hz-change-hint">{changeStateText(item)}</span>
            </button>
          {/each}
          {#if shown.length === 0}
            <EmptyState line>{query.trim() ? 'No change matches.' : 'No changes.'}</EmptyState>
          {/if}
        {/if}
      </div>
    </div>
  {/if}
</span>

<style>
  .hz-change-picker { display: inline-flex; position: relative; max-width: 100%; min-width: 0; }
  .hz-change-trigger { cursor: pointer; font: inherit; max-width: 100%; min-width: 0; border-color: transparent; }
  /* Borderless at rest, like the rest of the workspace header: a quiet fill on hover and while its list is open, and
     the box only for keyboard focus. */
  .hz-change-trigger:hover, .hz-change-trigger.open { border-color: transparent; background: color-mix(in srgb, var(--text-bright) 8%, transparent); color: var(--text); }
  .hz-change-trigger.open { background: color-mix(in srgb, var(--text-bright) 10%, transparent); }
  .hz-change-trigger:focus-visible { outline: none; border-color: var(--border-strong); }
  .hz-change-text { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .hz-change-pop {
    z-index: var(--layer-popup);
    display: flex;
    flex-direction: column;
    min-width: min(440px, calc(100vw - 16px));
    max-width: min(560px, calc(100vw - 16px));
    background: var(--surface-panel);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-pop);
    overflow: hidden;
  }
  :global(.hz-change-search.hl-search) { border-width: 0 0 1px; }
  .hz-change-list { flex: 1; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; padding: 2px 0; }
  .hz-change-option {
    display: flex;
    align-items: center;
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
  .hz-change-option.active { background: color-mix(in srgb, var(--primary) 16%, transparent); }
  .hz-change-option.current .hz-change-name { color: var(--accent); }
  .hz-change-check { flex: none; width: 13px; display: inline-flex; align-items: center; color: var(--primary); }
  /* The name keeps its width up to half the row, the title gives way first: the id is what the branch and folder say. */
  .hz-change-name { flex: none; max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hz-change-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font: var(--type-hint) var(--sans); }
  .hz-change-hint { flex: none; margin-left: auto; padding-left: 8px; color: var(--faint); font: var(--type-hint) var(--sans); }
</style>
