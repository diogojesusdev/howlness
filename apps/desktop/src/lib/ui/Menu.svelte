<script lang="ts">
/** The popup that holds `MenuItem`s. The caller positions it (usually inside a `position: relative` wrapper). */
import type { Snippet } from 'svelte';

let {
  class: extra = '',
  children,
  ...rest
}: {
  class?: string;
  children: Snippet;
  [key: string]: unknown;
} = $props();
</script>

<div role="menu" {...rest} class={`ws-menu ${extra}`.trim()}>{@render children()}</div>
