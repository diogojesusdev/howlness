<script lang="ts">
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';

/**
 * Asks before a rewind, because it is the one edit here that cannot be taken back: the prompt being edited and
 * everything after it leave the thread and the model's memory of it. The files the agent changed stay as they are.
 */
const pending = $derived(store.rewindPending);
const lost = $derived(pending ? `${pending.messages} message${pending.messages === 1 ? '' : 's'} and ${pending.tools} tool call${pending.tools === 1 ? '' : 's'}` : '');
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape' && pending) store.cancelRewind(); }} />

{#if pending}
  <div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) store.cancelRewind(); }}>
    <div class="hl-modal rw-dialog" role="dialog" aria-modal="true" aria-label="Rewind the session">
      <header class="hl-modal-head">
        <span><Icon name="rotate-cw" size={14} /> Rewind to this prompt?</span>
        <IconButton icon="x" label="Cancel" onclick={() => store.cancelRewind()} />
      </header>
      <div class="hl-modal-body">
        <p class="rw-note">
          This takes the session back to just before this prompt and sends your edited one from there. You lose everything
          after it — {lost} — from the thread and from what the agent remembers, and it cannot be undone.
        </p>
        <p class="rw-note rw-faint">Files the agent already changed are not reverted.</p>
        <div class="rw-actions">
          <Button onclick={() => store.cancelRewind()}>Keep the session as it is</Button>
          <Button variant="danger" icon="rotate-cw" onclick={() => void store.confirmRewind()}>Rewind and send</Button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .rw-dialog { width: min(460px, 92vw); }
  .rw-note { color: var(--text); font-size: 12.5px; line-height: 1.45; margin: 0 0 8px; }
  .rw-faint { color: var(--muted); }
  .rw-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
</style>
