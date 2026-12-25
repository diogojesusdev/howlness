<script lang="ts">
import Choice from '../ui/Choice.svelte';
import Dialog from '../ui/Dialog.svelte';
import { shortModel } from '../format';
import { chatStore } from '../store.svelte';
const store = chatStore();

/**
 * Appears when the model is swapped while a turn is running. The swap is not applied
 * yet: the user says whether the running turn should be interrupted, or whether the new
 * model should wait for the next prompt.
 */
const pending = $derived(store.modelSwitch);
const target = $derived(pending ? shortModel(pending.to) : '');
const previous = $derived(pending?.from ? shortModel(pending.from) : null);
</script>

{#if pending}
  <Dialog title={`Switch to ${target}?`} label="Switch model mid-turn" icon="cpu" width={460} closeLabel="Cancel" onclose={() => store.cancelModelSwitch()}>
    <p class="ms-note">A turn is running{previous ? ` on ${previous}` : ''}. What should happen to it?</p>
    <div class="hl-choices">
      <Choice icon="zap" title="Interrupt and continue" onclick={() => void store.resolveModelSwitch('interrupt')}>
        Stops the turn now, switches to {target}, and asks the agent to carry on where it stopped.
      </Choice>
      <Choice icon="clock" title="Use it on the next prompt" onclick={() => void store.resolveModelSwitch('defer')}>
        This turn finishes as it started. Your next message uses {target}.
      </Choice>
    </div>
  </Dialog>
{/if}

<style>
  .ms-note { margin: 0; color: var(--muted); }
</style>
