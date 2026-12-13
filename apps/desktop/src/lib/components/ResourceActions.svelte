<script lang="ts">
/**
 * The two buttons every skill, agent and MCP server carries wherever it can be switched or picked: read it in the app's
 * read-only Markdown viewer, and show its folder in the file explorer. Name it, and the engine finds the file.
 * `folder` is off for one that ships inside howlness (no file on disk to show).
 */
import IconButton from '../ui/IconButton.svelte';
import { openResourceFolder, viewResource, type ResourceRef } from '../resourceView.svelte';

let { resource, folder = true, size = 'sm' }: { resource: ResourceRef; folder?: boolean; size?: 'sm' | 'md' } = $props();
let opening = $state(false);

async function openFolder(event: MouseEvent): Promise<void> {
  event.stopPropagation();
  opening = true;
  try { await openResourceFolder(resource); } finally { opening = false; }
}
</script>

<span class="res-actions" data-testid={`res-actions-${resource.kind}-${resource.name}`}>
  <IconButton {size} icon="file-text" label={`View ${resource.name} (read-only)`} onclick={(event: MouseEvent) => { event.stopPropagation(); viewResource(resource); }} />
  {#if folder}
    <IconButton {size} icon="open-explorer" label={`Show the folder of ${resource.name} in the file explorer`} busy={opening} disabled={opening} onclick={openFolder} />
  {/if}
</span>

<style>
  .res-actions { display: inline-flex; gap: 2px; align-items: center; flex: none; }
</style>
