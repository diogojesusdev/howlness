<script lang="ts">
import Chip from '../ui/Chip.svelte';
import type { SpecDetail } from '@howlness/protocol';
import Markdown from '../components/Markdown.svelte';
import ArtifactDoc from './ArtifactDoc.svelte';
import { fileFind } from '../fileFind.svelte';

/** A main spec: its requirements one by one, or the whole file (editable). */
let { spec }: { spec: SpecDetail } = $props();

let mode = $state<'requirements' | 'file'>('requirements');
</script>

<div class="os-spec" use:fileFind={{ key: spec.path }}>
  <header class="os-detail-head">
    <div class="os-detail-title">
      <span class="ws-key">Spec</span>
      <h3>{spec.id}</h3>
      <Chip>{spec.requirements} requirement{spec.requirements === 1 ? '' : 's'}</Chip>
    </div>
    <div class="ws-seg" role="group" aria-label="Spec view">
      <button type="button" aria-pressed={mode === 'requirements'} onclick={() => (mode = 'requirements')}>Requirements</button>
      <button type="button" aria-pressed={mode === 'file'} onclick={() => (mode = 'file')}>File</button>
    </div>
  </header>
  {#if mode === 'requirements'}
    {#if spec.items.length === 0}
      <p class="ws-faint small">No <code>### Requirement:</code> headings in this spec.</p>
    {/if}
    {#each spec.items as item, index (`${index}:${item.name}`)}
      <details class="os-req" open={spec.items.length <= 6}>
        <summary><span class="os-req-name">{item.name}</span></summary>
        <Markdown text={item.text.replace(/^###\s+Requirement:.*\n?/, '')} />
      </details>
    {/each}
  {:else}
    <ArtifactDoc doc={{ path: spec.path, text: spec.text, etag: spec.etag, editable: true }} />
  {/if}
</div>
