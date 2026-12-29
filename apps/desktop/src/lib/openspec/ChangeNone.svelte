<script lang="ts">
/**
 * What an OpenSpec view says when its folder has no single active change to draw (ADR-0082): none on the branch (and where
 * to start one), or several (and which, since nothing picks one for the user).
 */
import type { ChangeSummary } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import type { ChangeViewState } from './changePick';
import { newChange } from './newChange.svelte';
import { progressView } from './progress.svelte';

let { scopeId, view, changes, class: extra = '' }: {
  scopeId: string;
  view: ChangeViewState;
  changes: ChangeSummary[];
  class?: string;
} = $props();

const candidates = $derived(view.ids.map((id) => changes.find((change) => change.id === id)).filter((change): change is ChangeSummary => !!change));
</script>

{#if view.kind === 'several'}
  <div class={`cn-several ${extra}`.trim()} role="group" aria-label={`Open changes on ${view.branch ?? 'this folder'}`}>
    <p class="hl-none-line">{view.ids.length} open changes{view.branch ? ` on ${view.branch}` : ''}. Pick the one to show:</p>
    {#each candidates as change (change.id)}
      <button type="button" class="cn-row" data-tip={`${change.title}\n${change.step}: ${change.label}`} onclick={() => progressView.choose(scopeId, change.id)}>
        <span class="cn-name">{change.name}</span><span class="cn-step">{change.label}</span>
      </button>
    {/each}
  </div>
{:else}
  <EmptyState line class={extra}>
    {view.branch ? `No open change on ${view.branch}. Switch branch, or ` : 'No open change yet. '}
    {#snippet action()}<Button size="sm" icon="plus" quiet onclick={() => newChange.open(scopeId)}>New change…</Button>{/snippet}
  </EmptyState>
{/if}

<style>
  .cn-several { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .cn-several .hl-none-line { padding: 0 8px; }
  .cn-row { display: flex; align-items: baseline; gap: 8px; min-width: 0; padding: 4px 8px; border: 0; background: transparent; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
  .cn-row:hover { background: color-mix(in srgb, var(--text-bright) 8%, transparent); }
  .cn-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cn-step { flex: none; color: var(--faint); font-size: var(--type-hint); }
</style>
