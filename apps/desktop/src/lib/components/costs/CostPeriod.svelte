<script lang="ts">
/**
 * Which time the cost views show: a preset, arrows to go back and forward, and the dates, which open exact ones.
 * A span picked on the chart shows here too on the views without a chart. The buttons of the view sit at the right.
 */
import { onMount, type Snippet } from 'svelte';
import type { CostSummary } from '@howlness/protocol';
import { costs } from '../../costs/costs.svelte';
import { PRESETS, dateField, rangeText, readDates } from '../../costs/period';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import Field from '../../ui/Field.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Input from '../../ui/Input.svelte';
import Popover from '../../ui/Popover.svelte';
import Segmented from '../../ui/Segmented.svelte';

let { summary = null, chart = false, children }: { summary?: CostSummary | null; chart?: boolean; children?: Snippet } = $props();

let picking = $state(false);
let from = $state('');
let to = $state('');
let problem = $state<string | null>(null);
const today = dateField(Date.now());
const custom = $derived(!!costs.period.custom);

function openDates(toggle: () => void): void {
  from = dateField(costs.span.from);
  to = dateField(Math.min(costs.span.to - 1, Date.now()));
  problem = null;
  toggle();
}

function show(event: SubmitEvent): void {
  event.preventDefault();
  const span = readDates(from, to);
  if (typeof span === 'string') {
    problem = span;
    return;
  }
  picking = false;
  costs.dates(...span);
}

// A turn that ends while the view is open adds to it.
onMount(() => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = store.onEvent((event) => {
    if (event.type !== 'run.end' || timer) return;
    timer = setTimeout(() => { timer = undefined; costs.refresh(); }, 1500);
  });
  return () => { clearTimeout(timer); stop(); };
});
</script>

<div class="cost-period">
  <Segmented label="Period" value={custom ? null : costs.period.preset} onchange={(next) => costs.preset(next)} options={PRESETS} />
  <span class="cost-dates">
    <IconButton quiet size="md" icon="chevron-left" label="Earlier" disabled={custom} onclick={() => costs.go(1)} />
    <Popover bind:open={picking} label="Choose exact dates" class="cost-dates-pop">
      {#snippet trigger({ open, toggle })}
        <Button quiet class="cost-range" title={open ? undefined : 'Choose exact dates'} aria-expanded={open} onclick={() => openDates(toggle)}>{rangeText(costs.span.from, costs.span.to)}</Button>
      {/snippet}
      <form class="cost-dates-form" onsubmit={show}>
        <Field label="From"><Input type="date" bind:value={from} max={today} required /></Field>
        <Field label="To"><Input type="date" bind:value={to} max={today} required /></Field>
        {#if problem}<p class="ws-err small" role="alert">{problem}</p>{/if}
        <Button type="submit">Show</Button>
      </form>
    </Popover>
    <IconButton quiet size="md" icon="chevron-right" label="Later" disabled={custom || costs.period.back === 0} onclick={() => costs.go(-1)} />
  </span>
  {#if costs.trail.length}<Button quiet onclick={() => costs.back()}>Back</Button>
  {:else if costs.period.back > 0}<Button quiet onclick={() => costs.latest()}>Latest</Button>{/if}
  {#if !chart && costs.bars}
    <Button quiet title="Show the whole period again" onclick={() => (costs.bars = null)}>Only {rangeText(...costs.range(summary))} · Clear</Button>
  {/if}
  <span class="grow"></span>
  {@render children?.()}
</div>

<style>
  .cost-period { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; min-width: 0; }
  .cost-dates { display: inline-flex; align-items: center; gap: 2px; }
  .cost-dates :global(.cost-range) { min-width: 136px; justify-content: center; font-weight: 600; color: var(--text); }
  .cost-dates-form { display: grid; gap: 8px; padding: 10px; min-width: 200px; }
  .cost-dates-form p { margin: 0; }
  .cost-dates-form :global(input) { color-scheme: dark; }
</style>
