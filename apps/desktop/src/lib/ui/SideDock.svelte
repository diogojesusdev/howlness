<script lang="ts">
/**
 * The one column on the right of the chat, holding the side panel (`components/RightPanel.svelte`: one `TabDockPanel`
 * switching between OpenSpec Overview and Session artifacts) instead of one column per subject.
 * While the panel is open the column has a resizable width (remembered); collapsed, the column shrinks to a thin strip
 * whose whole length expands it again. It can still hold several panels stacked top to bottom, so more than one of
 * them shares that width and height.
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
  .sd > :global(.tp:first-child) { border-top: 0; }
  @media (max-width: 700px) {
    .sd, .sd.sd-open { width: 100% !important; max-width: 100%; max-height: none; border-left: 0; border-bottom: 1px solid var(--border); order: -1; }
    /* A panel is `flex: 1 1 0` of this column, so the column needs a definite height while it is open; half the row,
       with a usable floor: on a short window (zoomed in) the sessions row scrolls instead of squeezing the panel to a
       header and a sliver of content. Collapsed it keeps to its strip row. */
    .sd.sd-open { height: 50%; min-height: 180px; max-height: 100%; }
    :global(.sd-divider) { display: none; }
  }
</style>
