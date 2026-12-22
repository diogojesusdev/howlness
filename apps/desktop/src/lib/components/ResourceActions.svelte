<script lang="ts">
/**
 * What every skill, persona and MCP server offers wherever it is listed: read it in the app's read-only viewer, and
 * show its folder. In a list they sit in the row's "⋯" menu, with whatever else the row adds as `children` (Delete);
 * `inline` keeps the two as icons, for a list that is itself a popup. `folder` is off for one with no file on disk.
 */
import type { Snippet } from 'svelte';
import Icon from './Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import MenuButton from '../ui/MenuButton.svelte';
import { openResourceFolder, viewResource, type ResourceRef } from '../resourceView.svelte';

let { resource, folder = true, inline = false, children }: {
  resource: ResourceRef;
  folder?: boolean;
  inline?: boolean;
  /** More `MenuItem`s for this row, after the two shared ones. */
  children?: Snippet;
} = $props();
let opening = $state(false);

async function openFolder(event: MouseEvent): Promise<void> {
  if (inline) event.stopPropagation();
  opening = true;
  try { await openResourceFolder(resource); } finally { opening = false; }
}
</script>

<span class="res-actions" data-testid={`res-actions-${resource.kind}-${resource.name}`}>
  {#if inline}
    <IconButton icon="eye" label={`View ${resource.name} (read-only)`} onclick={(event: MouseEvent) => { event.stopPropagation(); viewResource(resource); }} />
    {#if folder}<IconButton icon="open-explorer" label={`Show the folder of ${resource.name} in the file explorer`} busy={opening} onclick={openFolder} />{/if}
  {:else}
    <MenuButton label={`More for ${resource.name}`} busy={opening}>
      <MenuItem onclick={() => viewResource(resource)}><Icon name="eye" size={13} />View</MenuItem>
      {#if folder}<MenuItem onclick={openFolder}><Icon name="open-explorer" size={13} />Show in Explorer</MenuItem>{/if}
      {@render children?.()}
    </MenuButton>
  {/if}
</span>

<style>
  .res-actions { display: inline-flex; gap: 2px; align-items: center; flex: none; }
</style>
