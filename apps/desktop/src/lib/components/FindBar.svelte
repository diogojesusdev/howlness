<script lang="ts">
/**
 * Shared session/file find controls: a query, "n of m", previous / next and close.
 * Enter and F3 step forward, Shift+Enter and Shift+F3 step back, Escape closes.
 */
import { keyHint } from '../platform';
import Input from '../ui/Input.svelte';
import IconButton from '../ui/IconButton.svelte';

let {
  query = $bindable(''),
  el = $bindable(),
  index,
  total,
  onstep,
  onclose,
  label = 'Find in session',
}: {
  query?: string;
  el?: HTMLInputElement | null;
  /** The current hit, 0-based; -1 when there is none. */
  index: number;
  total: number;
  onstep: (step: 1 | -1) => void;
  onclose: () => void;
  label?: string;
} = $props();

function onkeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    onclose();
  } else if (event.key === 'Enter' || event.key === 'F3') {
    event.preventDefault();
    onstep(event.shiftKey ? -1 : 1);
  }
}
</script>

<div class="hl-find" role="search" data-find-skip>
  <Input bind:value={query} bind:el type="text" placeholder={label} aria-label={label} spellcheck={false} autocomplete="off" {onkeydown} class="hl-find-input" />
  <span class="hl-find-count ws-faint small" aria-live="polite">
    {#if !query.trim()}&nbsp;{:else if total === 0}no results{:else}{index + 1} of {total}{/if}
  </span>
  <IconButton icon="chevron-up" label={keyHint('Previous match (Shift+Enter)')} disabled={total === 0} onclick={() => onstep(-1)} />
  <IconButton icon="chevron-down" label="Next match (Enter)" disabled={total === 0} onclick={() => onstep(1)} />
  <IconButton action="close" label="Close find (Esc)" onclick={onclose} />
</div>

<style>
  .hl-find {
    position: absolute; top: 8px; right: 18px; z-index: 6;
    display: flex; align-items: center; gap: 4px; padding: 4px 6px;
    background: var(--surface-solid); border: 1px solid var(--border-strong); box-shadow: var(--shadow-pop);
  }
  .hl-find :global(.hl-find-input) { width: 200px; }
  .hl-find-count { min-width: 64px; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--muted); }
  :global(::highlight(hl-find)) { background: color-mix(in srgb, var(--primary) 35%, transparent); color: inherit; }
  :global(::highlight(hl-find-current)) { background: var(--accent); color: var(--bg); }
  :global(::highlight(hl-file-find)) { background: color-mix(in srgb, var(--primary) 35%, transparent); color: inherit; }
  :global(::highlight(hl-file-find-current)) { background: var(--accent); color: var(--bg); }
</style>
