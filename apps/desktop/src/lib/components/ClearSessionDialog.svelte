<script lang="ts">
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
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
    <div class="cs-dialog" role="dialog" aria-modal="true" aria-label="Clear this session">
      <header class="cs-head">
        <h2>Clear {title}?</h2>
        <IconButton quiet icon="x" label="Cancel" onclick={onCancel} />
      </header>
      <div class="cs-options">
        <button type="button" class="cs-choice" onclick={onClearView}>
          <span class="cs-icon"><Icon name="eye" size={16} /></span>
          <span class="cs-text">
            <strong>Clear view</strong>
            <small>Hides what the chat shows now. The history stays and the agent still remembers it; you can show it again.</small>
          </span>
        </button>
        <button type="button" class="cs-choice cs-danger" onclick={onForget}>
          <span class="cs-icon"><Icon name="trash" size={16} /></span>
          <span class="cs-text">
            <strong>Delete history</strong>
            <small>{forgetNote} This cannot be undone.</small>
          </span>
        </button>
      </div>
      <footer class="cs-foot">
        <Button onclick={onCancel}>Cancel</Button>
      </footer>
    </div>
  </div>
{/if}

<style>
  .cs-dialog { width: min(440px, 92vw); background: var(--bg); border: 1px solid var(--border-strong); box-shadow: var(--shadow-pop); }
  .cs-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 8px 4px 16px; }
  .cs-head h2 { margin: 0; font-size: 15px; font-weight: 700; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cs-options { display: grid; gap: 8px; padding: 8px 16px 4px; }
  .cs-choice {
    display: flex; align-items: flex-start; gap: 12px; width: 100%; text-align: left; padding: 11px 12px;
    border: 1px solid var(--border); background: color-mix(in srgb, var(--text-bright) 4%, transparent); color: var(--text); cursor: pointer;
    transition: border-color .14s, background .14s;
  }
  .cs-choice:hover, .cs-choice:focus-visible { border-color: var(--primary); background: color-mix(in srgb, var(--text-bright) 8%, transparent); outline: none; }
  .cs-icon { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; color: var(--muted); background: color-mix(in srgb, var(--text-bright) 7%, transparent); }
  .cs-text { display: grid; gap: 3px; min-width: 0; }
  .cs-text strong { font-size: 13px; font-weight: 600; }
  .cs-text small { color: var(--muted); font-size: 11.5px; line-height: 1.45; }
  .cs-danger .cs-icon { color: var(--error); background: color-mix(in srgb, var(--error) 14%, transparent); }
  .cs-danger:hover, .cs-danger:focus-visible { border-color: var(--error); background: color-mix(in srgb, var(--error) 10%, transparent); }
  .cs-foot { display: flex; justify-content: flex-end; padding: 8px 16px 14px; }
</style>
