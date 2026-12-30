<script lang="ts">
/**
 * One attached picture, full screen. Clicking anywhere but the picture closes it
 * (that is what "clicking outside" feels like when the rest of the window is
 * dimmed), and so do Escape and the × button. The listener is on `mousedown`, added
 * only once the overlay is on screen, so the click that opened it cannot close it.
 */
import { untrack } from 'svelte';
import type { AttachmentRef } from '@howlness/protocol';
import { chatStore } from '../store.svelte';
const store = chatStore();
import Icon from './Icon.svelte';

/** An attachment, or a picture already addressed by `src` (one shown in markdown). */
let { file, onClose }: { file: AttachmentRef | { name: string; src: string } | null; onClose: () => void } = $props();

let closeButton = $state<HTMLButtonElement | undefined>();

$effect(() => {
  if (!file) return;
  const openedFrom = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // Reading closeButton outside untrack() would make this effect re-run when the
  // binding lands, and the focus to give back would then be the close button.
  untrack(() => closeButton?.focus());

  const keydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  const mousedown = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('.img-overlay-picture, .img-overlay-close')) return;
    onClose();
  };
  document.addEventListener('keydown', keydown, true);
  document.addEventListener('mousedown', mousedown);
  return () => {
    document.removeEventListener('keydown', keydown, true);
    document.removeEventListener('mousedown', mousedown);
    openedFrom?.focus();
  };
});
</script>

{#if file}
  <div class="img-overlay" role="dialog" aria-modal="true" aria-label={`Image preview: ${file.name}`}>
    <button type="button" class="img-overlay-close" bind:this={closeButton}
      title="Close (Esc)" aria-label="Close preview" onclick={onClose}>
      <Icon name="x" size={16} stroke={2} />
    </button>
    <img class="img-overlay-picture" src={'src' in file ? file.src : store.api.attachmentUrl(file.id)} alt={file.name} draggable="false" />
  </div>
{/if}
