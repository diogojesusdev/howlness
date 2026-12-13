<script lang="ts">
/**
 * One panel of a SideDock. Open it has a header (its name, which toggles the panel when clicked, optional `extra`
 * next to the name and `actions` at the right, then the collapse arrow) over its body. Collapsed it is a compact
 * header row, or, when every panel of the dock is collapsed, a full-length strip; either way the whole of it expands
 * the panel. `edge` is what a collapsed panel shows beside its name (a count, a "new" dot).
 */
import { onDestroy, type Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import CollapseToggle from './CollapseToggle.svelte';
import { dock, dockAnyOpen } from './dock.svelte';

let {
  id,
  title,
  label,
  icon,
  open,
  onToggle,
  ariaLabel,
  extra,
  actions,
  edge,
  children,
}: {
  /** Unique within the dock. */
  id: string;
  /** Visible name: "Session artifacts". */
  title: string;
  /** Lower-case name for the tooltips: "session artifacts panel". */
  label: string;
  /** Optional icon shown before the name while open. */
  icon?: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  ariaLabel?: string;
  extra?: Snippet;
  actions?: Snippet;
  edge?: Snippet;
  children: Snippet;
} = $props();

$effect(() => {
  dock.open[id] = open;
});
onDestroy(() => {
  delete dock.open[id];
});

const anyOpen = $derived(dockAnyOpen());
</script>

{#if open}
  <section class="dp dp-open" aria-label={ariaLabel ?? title}>
    <header class="dp-head">
      {#if icon}<Icon name={icon as never} size={14} />{/if}
      <h3 class="dp-title"><CollapseToggle variant="title" side="right" collapsed={false} {label} {title} onToggle={(next) => onToggle(!next)} /></h3>
      {@render extra?.()}
      <span class="dp-grow"></span>
      {@render actions?.()}
      <CollapseToggle side="right" collapsed={false} {label} onToggle={(next) => onToggle(!next)} />
    </header>
    <div class="dp-body">{@render children()}</div>
  </section>
{:else}
  <section class="dp dp-closed" class:dp-strip={!anyOpen} aria-label={ariaLabel ?? title}>
    <CollapseToggle variant={anyOpen ? 'row' : 'strip'} side="right" collapsed {label} {title} onToggle={(next) => onToggle(!next)}>
      {@render edge?.()}
    </CollapseToggle>
  </section>
{/if}

<style>
  .dp { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .dp { border-top: 1px solid var(--border); }
  /* Open panels share the height; collapsed ones keep to their header row. */
  .dp-open { flex: 1 1 0; }
  .dp-closed { flex: none; }
  .dp-closed.dp-strip { flex: 1 1 0; }
  .dp-head { flex: none; display: flex; align-items: center; gap: 7px; padding: 6px 8px; border-bottom: 1px solid var(--border); color: var(--muted); }
  .dp-title { margin: 0; min-width: 0; font: 600 12.5px var(--sans); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dp-grow { flex: 1; }
  .dp-body { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; overflow: auto; }
</style>
