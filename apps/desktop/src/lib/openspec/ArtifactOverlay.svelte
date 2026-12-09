<script lang="ts">
import type { ChangeDetail } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import ArtifactDoc from './ArtifactDoc.svelte';
import DeltaDiff from './DeltaDiff.svelte';

/** One artifact of a change in an overlay, so it can be read (and edited) without leaving the Sessions tab. */
let { scopeId, detail, artifact, onClose, onReload }: {
  scopeId: string;
  detail: ChangeDetail;
  artifact: string;
  onClose: () => void;
  /** Reload the change after a save conflict. */
  onReload?: () => Promise<void> | void;
} = $props();

const info = $derived(detail.artifacts.find((item) => item.id === artifact) ?? null);
// A document outside the schema opens by its path, or (the human summary) by its file name.
const docs = $derived(info
  ? info.paths.map((path) => detail.documents.find((doc) => doc.path === path)).filter((doc) => !!doc)
  : detail.documents.filter((doc) => doc.path === artifact || doc.name === `${artifact}.md`));
const heading = $derived(info ? artifact : (docs[0]?.name.replace(/\.md$/, '') ?? artifact));
const isDelta = (path: string) => detail.deltas.some((delta) => delta.path === path);
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="hl-modal os-dialog os-artifact-overlay" role="dialog" aria-modal="true" aria-label={`${heading} of ${detail.name}`}>
    <header class="hl-modal-head">
      <Icon name="file-text" size={14} />
      <h2>{heading} <span class="os-id">{detail.name}</span></h2>
      <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Close" onclick={onClose}><Icon name="x" size={13} /></button>
    </header>
    <div class="hl-modal-body">
      {#if docs.length === 0}
        <p class="ws-faint small">Not written yet{info ? `: the schema expects ${info.generates}` : ''}.</p>
      {/if}
      {#each docs as doc (doc.path)}
        {#if isDelta(doc.path)}
          <ArtifactDoc {doc} {scopeId} onConflict={onReload}><DeltaDiff {scopeId} change={detail.id} path={doc.path} /></ArtifactDoc>
        {:else}
          <ArtifactDoc {doc} {scopeId} onConflict={onReload} />
        {/if}
      {/each}
    </div>
  </div>
</div>
