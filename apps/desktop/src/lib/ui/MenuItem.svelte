<script lang="ts">
/** One row of a popup menu (`Menu`). `danger` tints destructive rows. */
import type { Snippet } from 'svelte';

let {
  danger = false,
  disabled = false,
  title,
  immediate = false,
  class: extra = '',
  onclick,
  children,
  ...rest
}: {
  danger?: boolean;
  disabled?: boolean;
  /** Hover text for the app's own tooltip: it goes out as `data-tip`, never a native `title`. */
  title?: string;
  /** Show the tip at once instead of after the app's 350 ms. */
  immediate?: boolean;
  class?: string;
  onclick?: (event: MouseEvent) => void;
  children: Snippet;
  [key: string]: unknown;
} = $props();
const tip = $derived(title ? { 'data-tip': title, ...(immediate ? { 'data-tip-immediate': '' } : {}) } : {});
</script>

<button type="button" role="menuitem" {...rest} {...tip} class={`ws-menu-item ${danger ? 'danger' : ''} ${extra}`.trim()} {disabled} {onclick}>{@render children()}</button>
