<script lang="ts">
import type { Scope } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import { changeLine, NEW_CHANGE_PROMPT } from './changePick';
import { needsByChange } from './needs';
import { progressView } from './progress.svelte';
import { railChanges } from './rail.svelte';

/**
 * The "Change" row of an OpenSpec folder's card in the Workspaces rail: the
 * change the folder shows (the progress column and the session groups follow
 * it). Open changes first, archived ones after, tagged. "+ New change…" is
 * pinned at the end: it hands the workspace orchestrator a prompt to edit, so
 * a change starts with a sentence and no set-up step.
 */
let { scope }: { scope: Scope } = $props();

let open = $state(false);
let root = $state<HTMLElement | null>(null);

const active = $derived(railChanges.changes(scope.id));
const archived = $derived(railChanges.archived(scope.id));
const selected = $derived(railChanges.selected(scope.id));
const current = $derived([...(active ?? []), ...archived].find((change) => change.id === selected) ?? null);
const needs = $derived(needsByChange(store.app?.sessions ?? [], scope.id));
const needsTotal = $derived([...needs.values()].reduce((sum, n) => sum + n, 0));

async function pick(id: string) {
  open = false;
  progressView.choose(scope.id, id);
  if (store.scopeId !== scope.id) await store.selectScope(scope.id);
}

/** The workspace orchestrator: the newest live one that belongs to no change. */
const rootOrchestrator = () => (store.app?.sessions ?? [])
  .filter((session) => session.scopeId === scope.id && session.kind === 'orchestrator' && !session.archivedAt && !session.openspec)
  .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] ?? null;

async function startNew() {
  open = false;
  try {
    const orchestrator = rootOrchestrator();
    if (orchestrator) {
      await store.openSession(scope.id, orchestrator.id);
      store.prefillComposer(orchestrator.id, NEW_CHANGE_PROMPT);
    } else {
      store.newSessionIn(scope.id, 'orchestrator');
      store.prefillComposer(null, NEW_CHANGE_PROMPT);
    }
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

function onWindowClick(event: MouseEvent) {
  if (open && root && !root.contains(event.target as Node)) open = false;
}
</script>

<svelte:window onclick={onWindowClick} onkeydown={(event) => { if (open && event.key === 'Escape') open = false; }} />

<div class="hz-change" bind:this={root}>
  <button type="button" class="hz-change-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`Change of ${scope.label}`}
    title={current ? `${current.title}\n${changeLine(current)}` : 'Pick the change this folder shows'}
    onclick={() => (open = !open)}>
    <span class="hz-change-k">Change</span>
    <span class="hz-change-v" class:faint={!current}>{current ? (current.archived ? current.name : current.id) : active === null ? '…' : 'none yet'}</span>
    {#if needsTotal > 0}<span class="ws-status needs" title="A session waits for you"></span>{/if}
    <Icon name={open ? 'chevron-up' : 'chevron-down'} size={11} />
  </button>
  {#if open}
    <ul class="hz-change-list" role="listbox" aria-label={`Changes of ${scope.label}`}>
      {#each active ?? [] as change (change.id)}
        <li role="option" aria-selected={change.id === selected}>
          <button type="button" class="hz-change-opt" class:on={change.id === selected} onclick={() => void pick(change.id)}>
            <span class="hz-change-name">{change.id}</span>
            <span class="hz-change-meta">{change.label}{change.tasks ? ` ${change.tasks.done}/${change.tasks.total}` : ''}</span>
            {#if needs.get(change.id)}<span class="ws-status needs" title="A session of this change waits for you"></span>{/if}
          </button>
        </li>
      {/each}
      {#each archived as change (change.id)}
        <li role="option" aria-selected={change.id === selected}>
          <button type="button" class="hz-change-opt archived" class:on={change.id === selected} onclick={() => void pick(change.id)}>
            <span class="hz-change-name">{change.name}</span>
            <span class="hz-change-meta">archived{change.archivedOn ? ` ${change.archivedOn}` : ''}</span>
          </button>
        </li>
      {/each}
      <li role="presentation">
        <button type="button" class="hz-change-opt hz-change-new" onclick={() => void startNew()}
          title="Ask the workspace orchestrator to create a change: it makes the branch and starts it">
          <span class="hz-change-name">+ New change…</span>
        </button>
      </li>
    </ul>
  {/if}
</div>

<style>
  .hz-change { position: relative; margin: 1px 0 2px 18px; min-width: 0; }
  .hz-change-btn { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; padding: 3px 6px; border: 1px solid var(--border); background: transparent; color: var(--text); font: 500 11.5px/1.3 var(--mono); text-align: left; cursor: pointer; }
  .hz-change-btn:hover, .hz-change-btn[aria-expanded='true'] { border-color: var(--border-strong); }
  .hz-change-k { flex: none; color: var(--muted); font-weight: 600; }
  .hz-change-v { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hz-change-v.faint { color: var(--muted); }
  .hz-change-list { list-style: none; margin: 2px 0 0; padding: 3px; max-height: 260px; overflow-y: auto; border: 1px solid var(--border-strong); background: #29231f; }
  .hz-change-opt { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; padding: 4px 6px; border: 0; background: transparent; color: var(--text); font: 11.5px/1.3 var(--mono); text-align: left; cursor: pointer; }
  .hz-change-opt:hover { background: rgba(255, 255, 255, .06); }
  .hz-change-opt.on { background: rgba(255, 255, 255, .1); }
  .hz-change-opt.archived .hz-change-name { color: var(--muted); }
  .hz-change-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hz-change-meta { flex: none; color: var(--muted); font-size: 10.5px; }
  .hz-change-new { margin-top: 2px; border-top: 1px solid var(--border); color: var(--info); }
</style>
