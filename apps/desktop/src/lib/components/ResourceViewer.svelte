<script lang="ts">
/**
 * The read-only Markdown view of one skill, agent or MCP server, opened from any "view" button (`resourceView.svelte.ts`).
 * Mounted once in the app shell. Nothing here edits: authoring stays in Configure.
 */
import { api } from '../api';
import { fileFind } from '../fileFind.svelte';
import { closeResourceView, openResourceFolder, resourceViewing } from '../resourceView.svelte';
import { resourceQuery, withFrontmatterBlock } from '../resourceMarkdown';
import IconButton from '../ui/IconButton.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';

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

<svelte:window onkeydown={(event) => { if (event.key === 'Escape' && target) closeResourceView(); }} />

{#if target}
  <div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closeResourceView(); }}>
    <div class="hl-modal res-viewer" role="dialog" aria-modal="true" aria-label={`${noun} ${target.name}`} data-testid="resource-viewer" use:fileFind={{ key: target.name, content: '.res-body' }}>
      <header class="hl-modal-head">
        <span class="res-title"><Icon name="file-text" size={14} /> {noun}: {target.name}</span>
        {#if loaded?.dir}
          <IconButton icon="open-explorer" label="Show its folder in the file explorer" onclick={() => void openResourceFolder(target)} />
        {/if}
        <IconButton icon="x" label="Close" onclick={closeResourceView} />
      </header>
      <div class="hl-modal-body res-body">
        {#if failure}
          <p class="ws-faint small">{failure}</p>
        {:else if !loaded}
          <p class="ws-faint small"><Spinner size={12} /> Reading…</p>
        {:else}
          <span class="ws-faint small res-path">{loaded.path ?? 'Ships inside howlness (no file on disk)'} · read-only</span>
          <Markdown text={withFrontmatterBlock(loaded.markdown)} />
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .res-viewer { height: var(--modal-viewer-h); max-height: none; display: flex; flex-direction: column; overflow: hidden; }
  .res-title { flex: 1; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .res-body { flex: 1 1 0; min-height: 0; overflow: auto; overscroll-behavior: contain; grid-template-columns: minmax(0, 1fr); overflow-wrap: anywhere; }
  .res-body :global(pre) { overflow-x: auto; white-space: pre-wrap; }
  .res-path { font-family: var(--mono); word-break: break-all; }
</style>
