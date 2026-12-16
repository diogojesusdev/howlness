<script lang="ts">
import Button from '../ui/Button.svelte';
import Icon from '../components/Icon.svelte';
import { store } from '../store.svelte';
import { stageActionLabel } from '../openspec/stageStyle';

/**
 * What is about to start, over the composer that holds its prompt: the stage and the change, whether it will send a
 * follow-up because the stage already ran, and the dialog's "full prompt instead" switch. Nothing has started yet —
 * the session comes into existence when the message is sent, so this says what the send will do, not that it runs.
 */
const pending = $derived(store.stageDraft);
</script>

{#if pending}
  <div class="hl-stage-draft" role="status">
    <Icon name="play" size={12} />
    <span class="hl-stage-draft-text">
      This starts <strong>{stageActionLabel(pending.stage)}</strong> <span class="hl-stage-draft-change">{pending.change}</span>
      {#if pending.followUp}
        · as a <strong>follow-up</strong>: {pending.followUp}
      {:else}
        · nothing runs until you send
      {/if}
    </span>
    {#if pending.followUp}
      <Button size="sm" variant="ghost" pressed={pending.full}
        title={pending.full ? 'Sending the whole prompt again (the one below)' : 'Send the whole prompt again instead of a follow-up: the one below changes to it'}
        onclick={() => store.setStageDraftFull(!pending.full)}>{pending.full ? 'Full prompt' : 'Follow-up'}</Button>
    {/if}
    {#if !pending.enabled && pending.waitText}
      <span class="hl-stage-draft-wait" title={pending.waitText}>{pending.waitText}</span>
    {/if}
    <button type="button" class="hl-stage-draft-cancel" aria-label={`Do not start ${stageActionLabel(pending.stage)}`} title="Close this draft: nothing was created"
      onclick={() => store.cancelDraft()}>×</button>
  </div>
{/if}

<style>
  .hl-stage-draft {
    display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
    margin: 0 0 4px; padding: 3px 8px; min-width: 0;
    border: 1px dashed color-mix(in srgb, var(--primary) 55%, transparent); background: color-mix(in srgb, var(--primary) 7%, transparent);
    font-size: 11.5px; color: var(--muted);
  }
  .hl-stage-draft-text { min-width: 0; overflow-wrap: anywhere; }
  .hl-stage-draft-text strong { color: var(--text); font-weight: 600; }
  .hl-stage-draft-change { font: 11px var(--mono); color: var(--faint); }
  .hl-stage-draft-wait { color: var(--warn); font-size: 11px; }
  .hl-stage-draft-cancel { margin-left: auto; padding: 0 4px; border: 0; background: transparent; color: var(--faint); font-size: 14px; line-height: 1; cursor: pointer; }
  .hl-stage-draft-cancel:hover { color: var(--text); }
</style>
