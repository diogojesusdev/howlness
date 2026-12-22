<script lang="ts">
/**
 * What a page is for, said once: two or three sentences above it until the user closes them, then only a "?" that
 * brings them back. Use it instead of a permanent paragraph of explanation. `id` is remembered, so never reuse one.
 */
import type { Snippet } from 'svelte';
import IconButton from '../ui/IconButton.svelte';
import { help } from '../help.svelte';
import Icon from './Icon.svelte';

let { id, children }: { id: string; children: Snippet } = $props();
const closed = $derived(help.closed.includes(id));
</script>

{#if closed}
  <span class="how-again"><IconButton bare icon="circle-help" label="How this works" onclick={() => help.open(id)} /></span>
{:else}
  <div class="how" role="note">
    <Icon name="info" size={14} />
    <p>{@render children()}</p>
    <IconButton bare icon="x" label="Got it, close this" onclick={() => help.close(id)} />
  </div>
{/if}

<style>
  .how { display: flex; align-items: flex-start; gap: 9px; padding: 7px 8px 7px 10px; background: color-mix(in srgb, var(--info) 8%, transparent); color: var(--muted); }
  .how > :global(.hl-ico) { flex: none; margin-top: 2px; color: var(--info); }
  .how p { flex: 1; min-width: 0; max-width: 90ch; margin: 0; font-size: var(--type-hint); line-height: 1.5; }
  .how > :global(button) { margin-left: auto; }
  .how-again { justify-self: start; display: inline-flex; }
</style>
