<script lang="ts">
import { hookTrigger, type TimelineItem } from '@howlness/protocol';
import { outcomeLabel, outcomeTone } from '../hooks';
import Icon from './Icon.svelte';
import HookRunDialog from './HookRunDialog.svelte';

let { item }: { item: Extract<TimelineItem, { kind: 'hook' }> } = $props();
let open = $state<string | null>(null);

const label = $derived(hookTrigger(item.trigger)?.label ?? item.trigger);
</script>

<!-- One quiet line per trigger that ran hooks: the trigger, then each hook by name and what it did; a click opens the run. -->
<div class="hk-row" role="group" aria-label={`Agentic hooks · ${label}`}>
  <Icon name="zap" size={11} />
  <span class="hk-row-trigger">{label}</span>
  {#each item.runs as run (run.runId)}
    <button type="button" class={`hk-run tone-${outcomeTone(run.outcome) ?? 'none'}`} title={`${run.name}: ${outcomeLabel(run.outcome)}${run.detail ? ` — ${run.detail}` : ''}\nOpen this run`}
      onclick={() => (open = run.runId)}>
      <span class="hk-run-name">{run.name}</span>
      <span class="hk-run-outcome">{outcomeLabel(run.outcome)}</span>
      {#if run.detail && run.outcome !== 'nothing'}<span class="hk-run-detail">{run.detail}</span>{/if}
    </button>
  {/each}
</div>

{#if open}<HookRunDialog runId={open} onClose={() => (open = null)} />{/if}

<style>
  .hk-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; margin: 2px 0; font-size: 11.5px; color: var(--muted); }
  .hk-row-trigger { flex: none; }
  .hk-run { all: unset; cursor: pointer; display: inline-flex; align-items: baseline; gap: 5px; min-width: 0; max-width: 100%; padding: 0 6px; line-height: 18px; border: 1px solid var(--border); background: var(--panel); }
  .hk-run:hover { border-color: var(--primary); color: var(--text); }
  .hk-run:focus-visible { outline: 1px solid var(--primary); }
  .hk-run-name { color: var(--text); font-weight: 600; white-space: nowrap; }
  .hk-run-outcome { white-space: nowrap; }
  .hk-run-detail { min-width: 0; max-width: 46ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tone-err .hk-run-outcome { color: var(--danger, #e06c6c); }
  .tone-warn .hk-run-outcome { color: var(--warn); }
  .tone-ok .hk-run-outcome { color: var(--ok); }
  .tone-info .hk-run-outcome { color: var(--info); }
</style>
