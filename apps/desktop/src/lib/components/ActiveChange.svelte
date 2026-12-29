<script lang="ts">
/**
 * The change an OpenSpec folder is on (ADR-0082), named in the workspace header next to the branch picker. It is only
 * a label: the branch picker is the one way to switch, so this is text with no border, no chevron and no click, and
 * does not look like a second picker. What it says follows the branch: the one open change, none, several, or that the
 * branch is being switched.
 */
import type { ChangeSummary } from '@howlness/protocol';
import type { ChangeViewState } from '../openspec/changePick';
import Spinner from './Spinner.svelte';

let { view, changes, switchingTo = null }: {
  view: ChangeViewState;
  changes: ChangeSummary[] | null;
  /** The branch being switched to, while its changes are read. */
  switchingTo?: string | null;
} = $props();

const change = $derived(view.id ? changes?.find((item) => item.id === view.id) ?? null : null);
</script>

<span class="hz-active" aria-live="polite" aria-label="Active change">
  {#if switchingTo}
    <span class="hz-active-state"><Spinner size={11} /> Switching to {switchingTo}…</span>
  {:else if view.kind === 'loading'}
    <span class="hz-active-state"><Spinner size={11} /> Reading the change…</span>
  {:else if change}
    <span class="hz-active-title" data-tip={`${change.title}\n${change.name} · ${change.step}: ${change.label}`}>{change.title}</span>
    <span class="hz-active-step">{change.label}</span>
  {:else if view.kind === 'several'}
    <span class="hz-active-state" data-tip="Pick the change you want in OpenSpec Overview or the rail">{view.ids.length} open changes{view.branch ? ` on ${view.branch}` : ''}</span>
  {:else}
    <span class="hz-active-state">No open change{view.branch ? ` on ${view.branch}` : ''}</span>
  {/if}
</span>

<style>
  .hz-active { display: inline-flex; align-items: baseline; gap: 8px; flex: 1 1 0; min-width: 14ch; max-width: max-content; padding-left: 10px; border-left: 1px solid var(--hairline); line-height: 1.3; }
  .hz-active-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-bright); font-size: var(--type-control); font-weight: 600; }
  .hz-active-step { flex: none; color: var(--faint); font-size: var(--type-hint); white-space: nowrap; }
  .hz-active-state { display: inline-flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: var(--type-hint); }
</style>
