<script lang="ts">
/** Draws the question asked by `confirmAction`. Mounted once, in App.svelte. */
import { tick } from 'svelte';
import Button from './Button.svelte';
import Dialog from './Dialog.svelte';
import { confirms } from './confirm.svelte';

const request = $derived(confirms.current);
let cancelEl = $state<HTMLElement | null>(null);
let actionEl = $state<HTMLElement | null>(null);
// A destructive question holds the focus on Cancel, any other on its action: Enter then does the safe, expected thing.
$effect(() => {
  if (!request) return;
  const target = request.tone === 'danger' ? cancelEl : actionEl;
  void tick().then(() => target?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }));
});
</script>

{#if request}
  <Dialog title={request.title} icon={request.icon ?? (request.tone === 'danger' ? 'trash' : undefined)} role="alertdialog" width={460} closeLabel="Cancel" onclose={() => confirms.answer(false)}>
    {#if request.body}
      {#each request.body.split(/\n{2,}/) as paragraph, index (index)}<p class="hl-confirm-text">{paragraph}</p>{/each}
    {/if}
    {#if request.code}<pre class="hl-confirm-code">{request.code}</pre>{/if}
    {#snippet footer()}
      <span class="hl-confirm-slot" bind:this={cancelEl}><Button data-cancel onclick={() => confirms.answer(false)}>{request.cancel ?? 'Cancel'}</Button></span>
      <span class="hl-confirm-slot" bind:this={actionEl}><Button variant={request.tone === 'danger' ? 'danger' : 'primary'} onclick={() => confirms.answer(true)}>{request.action}</Button></span>
    {/snippet}
  </Dialog>
{/if}

<style>
  .hl-confirm-text { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
  .hl-confirm-code { margin: 0; padding: 8px 10px; max-height: 180px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--surface-sunken); color: var(--text-code); font-family: var(--mono); font-size: var(--type-code); }
  .hl-confirm-slot { display: contents; }
</style>
