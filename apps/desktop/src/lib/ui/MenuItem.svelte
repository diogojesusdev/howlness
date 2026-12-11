<script lang="ts">
/** One row of a popup menu (`Menu`). `danger` tints destructive rows. */
import type { Snippet } from 'svelte';

let {
  danger = false,
  disabled = false,
  title,
  class: extra = '',
  onclick,
  children,
  ...rest
}: {
  danger?: boolean;
  disabled?: boolean;
  title?: string;
  class?: string;
  onclick?: (event: MouseEvent) => void;
  children: Snippet;
  [key: string]: unknown;
} = $props();
</script>

<button type="button" role="menuitem" {...rest} class={`ws-menu-item ${danger ? 'danger' : ''} ${extra}`.trim()} {title} {disabled} {onclick}>{@render children()}</button>
