<script lang="ts">
import { shortModel } from '../format';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';

/**
 * Appears when the model is swapped while a turn is running. The swap is not applied
 * yet: the user says whether the running turn should be interrupted, whether the new
 * model should wait for the next prompt, or whether it should apply straight away.
 */
const pending = $derived(store.modelSwitch);
const target = $derived(pending ? shortModel(pending.to) : '');
const previous = $derived(pending?.from ? shortModel(pending.from) : null);
</script>

<svelte:window
  onkeydown={(event) => { if (event.key === 'Escape' && pending) store.cancelModelSwitch(); }}
/>

{#if pending}
  <div class="hl-modal-backdrop" role="presentation"
    onclick={(event) => { if (event.target === event.currentTarget) store.cancelModelSwitch(); }}>
    <div class="hl-modal ms-dialog" role="dialog" aria-modal="true" aria-label="Switch model mid-turn">
      <header class="hl-modal-head">
        <span><Icon name="cpu" size={14} /> Switch to {target}?</span>
        <button type="button" class="ws-btn-icon" aria-label="Cancel the model switch" title="Cancel" onclick={() => store.cancelModelSwitch()}>
          <Icon name="x" size={14} />
        </button>
      </header>
      <div class="hl-modal-body">
        <p class="ms-note">
          A turn is running{previous ? ` on ${previous}` : ''}. What should happen to it?
        </p>
        <button type="button" class="ms-choice" onclick={() => void store.resolveModelSwitch('interrupt')}>
          <span class="ms-choice-head"><Icon name="zap" size={13} /> Interrupt and continue</span>
          <small>Stops the turn now, switches to {target}, and asks the agent to carry on where it stopped.</small>
        </button>
        <button type="button" class="ms-choice" onclick={() => void store.resolveModelSwitch('defer')}>
          <span class="ms-choice-head"><Icon name="clock" size={13} /> Use it on the next prompt</span>
          <small>This turn finishes as it started. Your next message uses {target}.</small>
        </button>
        <button type="button" class="ms-choice" onclick={() => void store.resolveModelSwitch('now')}>
          <span class="ms-choice-head"><Icon name="play" size={13} /> Apply now</span>
          <small>Hands the running turn to {target} immediately, at whatever point it has reached.</small>
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .ms-dialog { width: min(460px, 92vw); }
  .ms-note { color: var(--muted); font-size: 12.5px; margin: 0 0 10px; }
  .ms-choice {
    display: flex; flex-direction: column; gap: 3px; width: 100%; text-align: left;
    padding: 9px 10px; margin-bottom: 6px; border-radius: 8px;
    border: 1px solid var(--border); background: transparent; color: var(--text); cursor: pointer;
  }
  .ms-choice:hover { border-color: var(--primary); background: var(--hover, rgba(127, 127, 127, 0.08)); }
  .ms-choice-head { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; }
  .ms-choice small { color: var(--muted); font-size: 11.5px; line-height: 1.35; }
</style>
