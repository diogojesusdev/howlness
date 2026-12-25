<script lang="ts">
import Dialog from '../ui/Dialog.svelte';
import Button from '../ui/Button.svelte';
import { chatStore } from '../store.svelte';
const store = chatStore();

/**
 * Asks before a rewind, because it is the one edit here that cannot be taken back: the prompt being edited and
 * everything after it leave the thread and the model's memory of it. The files the agent changed stay as they are.
 */
const pending = $derived(store.rewindPending);
const lost = $derived(pending ? `${pending.messages} message${pending.messages === 1 ? '' : 's'} and ${pending.tools} tool call${pending.tools === 1 ? '' : 's'}` : '');
</script>

{#if pending}
  <Dialog title="Rewind to this prompt?" label="Rewind the session" role="alertdialog" icon="undo" width={460} closeLabel="Cancel" onclose={() => store.cancelRewind()}>
        <p class="rw-note">
          This takes the session back to just before this prompt and sends your edited one from there. You lose everything
          after it — {lost} — from the thread and from what the agent remembers, and it cannot be undone.
        </p>
        <p class="rw-note rw-faint">Files the agent already changed are not reverted.</p>
    {#snippet footer()}
      <Button onclick={() => store.cancelRewind()}>Keep the session as it is</Button>
      <Button variant="danger" action="undo" onclick={() => void store.confirmRewind()}>Rewind and send</Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .rw-note { color: var(--text); line-height: 1.5; margin: 0; }
  .rw-faint { color: var(--muted); }
</style>
