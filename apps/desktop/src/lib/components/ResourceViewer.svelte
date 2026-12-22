<script lang="ts">
import { inFileManager } from '../platform';
import { fromAction } from 'svelte/attachments';
import Loading from '../ui/Loading.svelte';
import Dialog from '../ui/Dialog.svelte';
/**
 * The read-only Markdown view of one skill, agent or MCP server, opened from any "view" button (`resourceView.svelte.ts`).
 * Mounted once in the app shell. Nothing here edits: authoring stays in Configure.
 */
import { api } from '../api';
import { fileFind } from '../fileFind.svelte';
import { closeResourceView, openResourceFolder, resourceViewing } from '../resourceView.svelte';
import { resourceQuery, withFrontmatterBlock } from '../resourceMarkdown';
import IconButton from '../ui/IconButton.svelte';
import Markdown from './Markdown.svelte';

interface Loaded { name: string; path: string | null; dir: string | null; markdown: string }

const target = $derived(resourceViewing());
let loaded = $state<Loaded | null>(null);
let failure = $state<string | null>(null);

$effect(() => {
  const ref = target;
  loaded = null;
  failure = null;
  if (!ref) return;
  let current = true;
  api.get<Loaded>(`/api/resources/view?${resourceQuery(ref)}`)
    .then((data) => { if (current) loaded = data; })
    .catch((error) => { if (current) failure = error instanceof Error ? error.message : String(error); });
  return () => { current = false; };
});

const noun = $derived(target?.kind === 'mcp' ? 'MCP server' : target?.kind === 'agent' ? 'Persona' : 'Skill');
</script>

{#if target}
  <Dialog viewer title={`${noun}: ${target.name}`} label={`${noun} ${target.name}`} icon="file-text" bodyClass="res-body" data-testid="resource-viewer"
    onclose={closeResourceView} {@attach fromAction(fileFind, () => ({ key: target.name, content: '.res-body' }))}>
    {#snippet head()}
      {#if loaded?.dir}<IconButton quiet action="open-explorer" label={`Show its folder ${inFileManager()}`} onclick={() => void openResourceFolder(target)} />{/if}
    {/snippet}
        {#if failure}
          <p class="ws-faint small">{failure}</p>
        {:else if !loaded}
          <Loading what={noun === 'MCP server' ? 'the MCP server' : `the ${noun.toLowerCase()}`} />
        {:else}
          <span class="ws-faint small res-path">{loaded.path ?? 'Ships inside howlness (no file on disk)'} · read-only</span>
          <Markdown text={withFrontmatterBlock(loaded.markdown)} />
        {/if}
  </Dialog>
{/if}

<style>
  :global(.res-body) { overscroll-behavior: contain; grid-template-columns: minmax(0, 1fr); overflow-wrap: anywhere; }
  :global(.res-body pre) { overflow-x: auto; white-space: pre-wrap; }
  .res-path { font-family: var(--mono); word-break: break-all; }
</style>
