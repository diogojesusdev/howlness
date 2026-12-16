<script lang="ts">
/**
 * A block under a reply: a small label, then one `LineRow` per item, on a thin rule at the left. It costs a few lines
 * of the thread, not a panel: no frame, no card per item. Next steps (pick, then run) and Related sessions (open)
 * are both drawn with it. `compact` drops the label and the rule, for a list that sits under a tool call whose row
 * already says what it is. `foot` is whatever the block needs under its rows (the run bar of Next steps).
 */
import type { Snippet } from 'svelte';

let { label = '', ariaLabel = '', compact = false, class: extra = '', children, foot }: {
  label?: string;
  /** The group's accessible name; the label by default. */
  ariaLabel?: string;
  compact?: boolean;
  class?: string;
  children: Snippet;
  foot?: Snippet;
} = $props();
</script>

<div class={`ln ${compact ? 'compact' : ''} ${extra}`.trim()} role="group" aria-label={ariaLabel || label}>
  {#if label && !compact}<span class="ln-label">{label}</span>{/if}
  <div class="ln-list">{@render children()}</div>
  {@render foot?.()}
</div>

<style>
  .ln { display: grid; gap: 2px; padding: 2px 0 0 7px; border-left: 2px solid var(--border-strong); }
  .ln.compact { padding: 0; border-left: 0; }
  .ln-label { font: 9.5px var(--mono); text-transform: uppercase; letter-spacing: .08em; color: var(--faint); }
  .ln-list { display: grid; gap: 1px; }
</style>
