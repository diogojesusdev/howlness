<script lang="ts">
import Choice from '../ui/Choice.svelte';
import Dialog from '../ui/Dialog.svelte';
import Button from '../ui/Button.svelte';

/**
 * The session menu's "Clear…": one dialog that offers both ways of clearing. "Clear view" only hides what the
 * chat shows now; "Delete history" deletes the conversation: a lead (Workspace Master or Change Master) has its
 * history cleared in place and stays in the rail, while any other session is removed and a new one takes its place.
 * Choosing an option is the confirmation, so neither asks again. "Delete history" of a session that has sessions
 * of its own below it lists them with a count: the launched sessions are kept unless ticked, the sub-agents always
 * go with its history (they cannot outlive it), so their tick is shown locked.
 */
let { open, title, historyNote, launchedCount = 0, subagentCount = 0, onClearView, onForget, onCancel }: {
  open: boolean;
  title: string;
  /** What "Delete history" does to this session, in one sentence. */
  historyNote: string;
  /** The sessions it launched that are still around (not archived). */
  launchedCount?: number;
  /** The sub-agents it spawned that are still around. */
  subagentCount?: number;
  onClearView: () => void;
  onForget: (options: { launched: boolean }) => void;
  onCancel: () => void;
} = $props();

let withLaunched = $state(false);
// A dialog opened again starts from the safe choice: nothing but the history goes.
$effect(() => { if (open) withLaunched = false; });
</script>

{#if open}
  <Dialog title={`Clear ${title}?`} label="Clear this session" icon="eraser" width={460} closeLabel="Cancel" onclose={onCancel}>
    <div class="hl-choices">
      <Choice icon="eye" title="Clear view" onclick={onClearView}>
        Hides what the chat shows now. The history stays and the agent still remembers it; you can show it again.
      </Choice>
        <div class="cs-danger-group">
          <Choice danger icon="trash" title="Delete history" onclick={() => onForget({ launched: withLaunched && launchedCount > 0 })}>
            {historyNote} This cannot be undone.
          </Choice>
          {#if launchedCount > 0 || subagentCount > 0}
            <div class="cs-extras" role="group" aria-label="Also delete">
              {#if launchedCount > 0}
                <label class="cs-extra">
                  <input type="checkbox" bind:checked={withLaunched} />
                  <span>Also delete its <strong>{launchedCount}</strong> launched session{launchedCount === 1 ? '' : 's'}</span>
                </label>
              {/if}
              {#if subagentCount > 0}
                <label class="cs-extra locked" data-tip="A sub-agent cannot outlive the session that spawned it">
                  <input type="checkbox" checked disabled />
                  <span>Its <strong>{subagentCount}</strong> sub-agent{subagentCount === 1 ? '' : 's'} {subagentCount === 1 ? 'goes' : 'go'} with it</span>
                </label>
              {/if}
            </div>
          {/if}
        </div>
      </div>
    {#snippet footer()}<Button onclick={onCancel}>Cancel</Button>{/snippet}
  </Dialog>
{/if}

<style>
  .cs-danger-group { display: grid; border: 1px solid var(--border); }
  .cs-danger-group:hover, .cs-danger-group:focus-within { border-color: var(--error); }
  .cs-danger-group :global(.hl-choice) { border: 0; }
  .cs-extras { display: grid; gap: 6px; padding: 8px 12px 10px 48px; border-top: 1px solid var(--border); }
  .cs-extra { display: flex; align-items: center; gap: 8px; font-size: var(--type-hint); color: var(--text); cursor: pointer; }
  .cs-extra.locked { color: var(--muted); cursor: default; }
  .cs-extra strong { font-weight: 700; }
</style>
