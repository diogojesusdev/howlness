<script lang="ts">
/**
 * Where the text of a comment is written: the box, a rendered preview (a GitHub suggestion block is easy to break by
 * hand), and the buttons its place needs. Ctrl+Enter does the main action, Escape cancels.
 */
import { keyHint } from '../../platform';
import { onMount, type Snippet } from 'svelte';
import Button from '../../ui/Button.svelte';
import Textarea from '../../ui/Textarea.svelte';
import Markdown from '../Markdown.svelte';

let { value = $bindable(''), label, placeholder = 'Write a comment…', submit, busy = false, focus = true, previews = true, onsubmit, oncancel, more }: {
  value?: string;
  /** Accessible name of the box. */
  label: string;
  placeholder?: string;
  /** The main action, as its button says it. */
  submit: string;
  busy?: boolean;
  /** Take the keyboard as soon as it appears. */
  focus?: boolean;
  /** Offer a rendered preview: off for text that is not posted anywhere. */
  previews?: boolean;
  onsubmit: () => void;
  oncancel?: () => void;
  /** Other actions beside the main one. */
  more?: Snippet;
} = $props();

let el = $state<HTMLTextAreaElement | null>(null);
let preview = $state(false);
const ready = $derived(!!value.trim() && !busy);

onMount(() => { if (focus) el?.focus({ preventScroll: true }); });

function key(event: KeyboardEvent): void {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    if (ready) onsubmit();
  } else if (event.key === 'Escape' && oncancel) {
    event.stopPropagation();
    oncancel();
  }
}
</script>

<div class="rv-box">
  {#if preview}
    <div class="rv-preview"><Markdown text={value || '_Nothing written yet._'} github /></div>
  {:else}
    <Textarea autosize minRows={2} maxRows={16} bind:value bind:el {placeholder} aria-label={label} onkeydown={key} />
  {/if}
  <div class="rv-actions">
    <Button size="sm" variant="default" class="rv-main-action" {busy} disabled={!ready} title={keyHint('Ctrl+Enter')} onclick={onsubmit}>{submit}</Button>
    {@render more?.()}
    {#if oncancel}<Button size="sm" quiet onclick={oncancel}>Cancel</Button>{/if}
    <span class="grow"></span>
    {#if previews}<Button size="sm" quiet pressed={preview} onclick={() => (preview = !preview)}>{preview ? 'Write' : 'Preview'}</Button>{/if}
  </div>
</div>
