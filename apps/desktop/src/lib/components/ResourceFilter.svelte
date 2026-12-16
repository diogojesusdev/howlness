<script lang="ts">
/** The filter box of a resource list: a search field with a clear button. One look for every list. */
import Input from '../ui/Input.svelte';
import IconButton from '../ui/IconButton.svelte';
import Icon from './Icon.svelte';

let { value = $bindable(''), noun }: { value?: string; noun: string } = $props();
</script>

<div class="rf">
  <Icon name="search" size={12} />
  <Input bind:value type="text" placeholder={`Filter ${noun}`} spellcheck="false" aria-label={`Filter ${noun}`} />
  {#if value}<IconButton bare icon="x" label="Clear the filter" onclick={() => (value = '')} />{/if}
</div>

<style>
  .rf { display: inline-flex; align-items: center; gap: 4px; min-width: 150px; flex: 1 1 150px; max-width: 280px; padding-left: 7px; border: 1px solid var(--border-strong); background: var(--surface-field); color: var(--muted); }
  .rf :global(input) { flex: 1; min-width: 0; border: 0; background: transparent; padding: 3px 4px; font-size: 12px; outline: none; }
</style>
