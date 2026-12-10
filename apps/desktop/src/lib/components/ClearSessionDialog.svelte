<script lang="ts">
import Icon from './Icon.svelte';

/**
 * The session menu's "Clear…": one dialog that offers both ways of clearing. "Clear view" only hides what the
 * chat shows now; "Delete history" forgets the conversation (the session is removed and a new one takes its
 * place). Choosing an option is the confirmation, so neither asks again.
 */
let { open, title, forgetNote, onClearView, onForget, onCancel }: {
  open: boolean;
  title: string;
  /** What "Delete history" does to this session, in one sentence. */
  forgetNote: string;
  onClearView: () => void;
  onForget: () => void;
  onCancel: () => void;
} = $props();
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape' && open) onCancel(); }} />

{#if open}
  <div class="hl-modal-backdrop" role="presentation"
    onclick={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <div class="hl-modal cs-dialog" role="dialog" aria-modal="true" aria-label="Clear this session">
      <header class="hl-modal-head">
        <span><Icon name="eraser" size={14} /> Clear {title}?</span>
        <button type="button" class="ws-btn-icon" aria-label="Cancel" title="Cancel" onclick={onCancel}>
          <Icon name="x" size={14} />
        </button>
      </header>
      <div class="hl-modal-body">
        <button type="button" class="cs-choice" onclick={onClearView}>
          <span class="cs-choice-head"><Icon name="eye" size={13} /> Clear view</span>
          <small>Hides what the chat shows now. The history stays and the agent still remembers it; you can show it again.</small>
        </button>
        <button type="button" class="cs-choice cs-danger" onclick={onForget}>
          <span class="cs-choice-head"><Icon name="trash" size={13} /> Delete history</span>
          <small>{forgetNote} This cannot be undone.</small>
        </button>
        <div class="cs-foot">
          <button type="button" class="ws-btn-small" onclick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .cs-dialog { width: min(460px, 92vw); }
  .cs-choice {
    display: flex; flex-direction: column; gap: 3px; width: 100%; text-align: left;
    padding: 9px 10px; margin-bottom: 6px; border-radius: 8px;
    border: 1px solid var(--border); background: transparent; color: var(--text); cursor: pointer;
  }
  .cs-choice:hover { border-color: var(--primary); background: var(--hover, rgba(127, 127, 127, 0.08)); }
  .cs-choice-head { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; }
  .cs-choice small { color: var(--muted); font-size: 11.5px; line-height: 1.35; }
  .cs-danger { border-color: color-mix(in srgb, var(--error) 55%, var(--border)); }
  .cs-danger .cs-choice-head { color: var(--error); font-weight: 600; }
  .cs-danger:hover { border-color: var(--error); background: color-mix(in srgb, var(--error) 14%, transparent); }
  .cs-foot { display: flex; justify-content: flex-end; margin-top: 4px; }
</style>
