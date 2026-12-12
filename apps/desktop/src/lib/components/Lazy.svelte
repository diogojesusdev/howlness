<script lang="ts" generics="P extends Record<string, unknown>">
import type { Component } from 'svelte';

/**
 * Renders a component that is loaded on first use (see `screens.ts`). Nothing shows while it loads (it is
 * milliseconds once the page is up); a module that fails to load says so here instead of taking the page down.
 */
let { load, props }: { load: () => Promise<{ default: Component<P> }>; props: P } = $props();
</script>

{#await load() then module}
  <module.default {...props} />
{:catch error}
  <p class="ws-err small" role="alert">This view did not load: {error instanceof Error ? error.message : String(error)}</p>
{/await}
