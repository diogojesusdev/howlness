<script lang="ts">
/**
 * Messages waiting in a session's queue, on the row or card of that session: the list mark the chat's own queue header
 * uses, with the count beside it, borderless and one line tall so it reads as part of the line it sits on rather than a
 * badge of its own. The row's click opens the session (whose chat holds the queue); this is a mark, not a control.
 */
import Icon from './Icon.svelte';

let { count }: { count: number } = $props();
const words = (n: number) => `${n} queued message${n === 1 ? '' : 's'}`;
</script>

{#if count > 0}
  <span class="hz-queued" role="img" aria-label={words(count)} data-tip={words(count)}>
    <Icon name="list-checks" size={10} /><span class="hz-queued-count">{count}</span>
  </span>
{/if}

<style>
  .hz-queued { flex: none; display: inline-flex; align-items: center; gap: 2px; color: var(--muted); font-size: var(--type-micro); line-height: 14px; white-space: nowrap; }
  .hz-queued :global(.hl-ico) { opacity: .85; }
  .hz-queued-count { font-family: var(--mono); font-weight: 600; }
</style>
