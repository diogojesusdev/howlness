<script lang="ts">
import type { OpenSpecInfo } from '@howlness/protocol';
import Icon from './Icon.svelte';

/**
 * "This workspace is an OpenSpec root", as one small tag: the workspace header says it next to the name and the
 * rail says it under the row's label, so both read as a property of the folder. It shows for every root (with a
 * store or without, with a change picked or not); the change being worked on is a separate chip.
 */
let { info, size = 11, quiet = false }: { info: OpenSpecInfo; size?: number; quiet?: boolean } = $props();

const changes = $derived(info.activeChanges === 0
  ? 'no active changes'
  : `${info.activeChanges} active change${info.activeChanges === 1 ? '' : 's'}`);
const title = $derived(`OpenSpec root ${info.root} · ${changes}${info.storeId ? ` · store ${info.storeId}` : ''}`);
</script>

<span class="hz-os-badge" class:quiet {title}><Icon name="layers" {size} /><span class="hz-os-label">openspec</span></span>

<style>
  .hz-os-badge { flex: none; display: inline-flex; align-items: center; gap: 3px; padding: 0 5px; border: 1px solid var(--border-strong); color: var(--info); font: var(--type-micro)/16px var(--sans); white-space: nowrap; }
  /* Borderless chrome (the workspace header): the tag keeps its colour, not a box. */
  .hz-os-badge.quiet { border-color: transparent; }
</style>
