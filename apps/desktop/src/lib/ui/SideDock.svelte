<script lang="ts">
/**
 * The one column on the right of the chat that holds every side panel (OpenSpec progress, Session artifacts, …),
 * stacked top to bottom instead of side by side, so several panels do not each eat a column of width.
 * Put `DockPanel`s inside. While any panel is open the column has one shared, resizable width (remembered), the open
 * panels share its height and the collapsed ones are compact header rows. When every panel is collapsed the column
 * shrinks to a thin strip column in which each panel is a full-height clickable strip.
 */
import type { Snippet } from 'svelte';
import { readSize, writeSize } from '../layout';
import ResizeHandle from '../components/ResizeHandle.svelte';
import { dock, dockAnyOpen } from './dock.svelte';

let { children }: { children: Snippet } = $props();

let width = $state(readSize('dockWidth', 400, 260, 1000));
const anyOpen = $derived(dockAnyOpen() && Object.keys(dock.open).length > 0);
</script>

{#if anyOpen}
  <ResizeHandle class="sd-divider" value={width} min={260} max={1000} invert label="Resize the side panels"
    onchange={(value) => { width = value; writeSize('dockWidth', value); }} />
{/if}
<div class="sd" class:sd-open={anyOpen} style={anyOpen ? `width:${width}px` : undefined} role="group" aria-label="Side panels">
  {@render children()}
</div>

<style>
  .sd {
    display: flex; flex-direction: column; flex: none; min-width: 0; min-height: 0; max-width: 70%; width: 34px;
    border-left: 1px solid var(--border); background: var(--bg);
  }
  /* The handle sits in a flex row here, not in a grid track like the other dividers. */
  :global(.sd-divider) { flex: none; width: 1px; }
  .sd > :global(.dp:first-child) { border-top: 0; }
  @media (max-width: 700px) {
    .sd, .sd.sd-open { width: 100% !important; max-width: 100%; max-height: 40%; border-left: 0; border-bottom: 1px solid var(--border); order: -1; }
    :global(.sd-divider) { display: none; }
  }
</style>
