<script lang="ts">
import { confirmDiscard } from '../ui/confirm.svelte';
import { fromAction } from 'svelte/attachments';
import EmptyState from '../ui/EmptyState.svelte';
import Dialog from '../ui/Dialog.svelte';
import Button from '../ui/Button.svelte';
import type { ChangeDetail } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import ArtifactDoc from './ArtifactDoc.svelte';
import DeltaDiff from './DeltaDiff.svelte';
import { reviewedFiles, reviewTitle } from './reviewed.svelte';
import { fileFind } from '../fileFind.svelte';

/**
 * One artifact of a change in an overlay, so it can be read, edited in place
 * and ticked as reviewed without leaving the Sessions tab. Closing it with
 * unsaved edits asks first.
 */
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
const mark = $derived(reviewedFiles.mark(scopeId, detail, artifact));

let unsaved = $state<Record<string, boolean>>({});
const anyUnsaved = $derived(Object.values(unsaved).some(Boolean));

async function close() {
  if (anyUnsaved && !(await confirmDiscard())) return;
  onClose();
}
</script>

<Dialog title={heading} subtitle={detail.name} label={`${heading} of ${detail.name}`} icon="file-text" class="os-artifact-overlay" onclose={() => void close()}
  {@attach fromAction(fileFind, () => ({ key: `${detail.id}:${artifact}`, content: '.hl-modal-body' }))}>
  {#snippet head()}
      {#if docs.length}
        <Button class="os-review-toggle" data-review={mark} pressed={mark === 'reviewed'} title={reviewTitle[mark]} onclick={() => reviewedFiles.toggle(scopeId, detail, artifact)}>
          <Icon name={mark === 'reviewed' ? 'circle-check' : mark === 'changed' ? 'circle-alert' : 'eye'} size={12} />
          {mark === 'reviewed' ? 'Reviewed' : mark === 'changed' ? 'Changed since review' : 'Mark reviewed'}
        </Button>
      {/if}
  {/snippet}
      {#if docs.length === 0}
        <EmptyState line>Not written yet{info ? `: the schema expects ${info.generates}` : ''}.</EmptyState>
      {/if}
      {#each docs as doc (doc.path)}
        {#if isDelta(doc.path)}
          <ArtifactDoc {doc} {scopeId} onConflict={onReload} onDirty={(dirty) => (unsaved[doc.path] = dirty)}><DeltaDiff {scopeId} change={detail.id} path={doc.path} /></ArtifactDoc>
        {:else}
          <ArtifactDoc {doc} {scopeId} onConflict={onReload} onDirty={(dirty) => (unsaved[doc.path] = dirty)} />
        {/if}
      {/each}
</Dialog>
