<script lang="ts">
import Chip from '../ui/Chip.svelte';
/**
 * The files attached to a message. Pictures show the picture itself so a paste or a
 * drop can be recognised at a glance; anything else keeps the icon-and-name chip.
 * Clicking a picture opens it full screen. Callers that can still change the list
 * pass `onRemove`; the transcript does not.
 *
 * Renders bare chips, not a container: the caller already has one (`hl-chips`) and
 * decides where the "uploading…" chip goes.
 */
import type { AttachmentRef } from '@howlness/protocol';
import { chatStore } from '../store.svelte';
const store = chatStore();
import Icon from './Icon.svelte';
import ImagePreview from './ImagePreview.svelte';

let {
  files,
  onRemove,
}: {
  files: AttachmentRef[];
  onRemove?: (file: AttachmentRef) => void;
} = $props();

let preview = $state<AttachmentRef | null>(null);

const icon = (kind: AttachmentRef['kind']) => (kind === 'image' ? 'image' : kind === 'document' ? 'file-text' : 'file');
</script>

{#each files as file (file.id)}
  {#if file.kind === 'image'}
    <span class="att-thumb-wrap">
      <button type="button" class="att-thumb" title={`${file.name} — click to enlarge`}
        aria-label={`Enlarge ${file.name}`} onclick={() => (preview = file)}>
        <img src={store.api.attachmentUrl(file.id)} alt={file.name} draggable="false" loading="lazy" />
        {#if file.number}<span class="att-num">#{file.number}</span>{/if}
      </button>
      {#if onRemove}
        <button type="button" class="att-thumb-remove" title={`Remove ${file.name}`} aria-label={`Remove ${file.name}`}
          onclick={() => onRemove(file)}>
          <Icon name="x" size={11} stroke={2} />
        </button>
      {/if}
    </span>
  {:else}
    <Chip title={file.name}>
      <Icon name={icon(file.kind)} size={12} />{#if file.number}<span class="att-num-inline">#{file.number}</span>{/if}{file.name}
      {#if onRemove}
        <button type="button" class="hl-chip-x" title={`Remove ${file.name}`} aria-label={`Remove ${file.name}`}
          onclick={() => onRemove(file)}>
          <Icon name="x" size={12} />
        </button>
      {/if}
    </Chip>
  {/if}
{/each}
<ImagePreview file={preview} onClose={() => (preview = null)} />
