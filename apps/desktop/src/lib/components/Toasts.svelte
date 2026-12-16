<script lang="ts">
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
</script>

<div class="hl-toasts" aria-live="polite">
  {#each store.toasts as toast (toast.id)}
    <div class="hl-toast {toast.level}" role="status">
      <span class="hl-toast-mark">
        <Icon name={toast.level === 'error' ? 'circle-alert' : toast.level === 'warn' ? 'triangle-alert' : 'info'} size={14} />
      </span>
      <span class="hl-toast-text">{toast.text}</span>
      <button type="button" class="hl-toast-x" aria-label="Dismiss this message" title="Dismiss" onclick={() => (store.toasts = store.toasts.filter((t) => t.id !== toast.id))}>
        <Icon name="x" size={13} />
      </button>
    </div>
  {/each}
</div>

<style>
  .hl-toasts {
    position: fixed;
    right: 14px;
    bottom: 14px;
    z-index: 200;
    display: grid;
    gap: 6px;
    max-width: 420px;
  }
  .hl-toast {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    padding: 10px 11px;
    background: var(--surface-panel);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-pop);
    font: 13px/1.45 var(--sans);
  }
  .hl-toast.error { border-color: var(--error); }
  .hl-toast.warn { border-color: var(--warn); }
  .hl-toast-mark { flex: 0 0 auto; display: inline-flex; align-items: center; color: var(--muted); margin-top: 1px; }
  .hl-toast.error .hl-toast-mark { color: var(--error); }
  .hl-toast.warn .hl-toast-mark { color: var(--warn); }
  .hl-toast-text { flex: 1; overflow-wrap: anywhere; }
  .hl-toast-x { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; margin: -2px -3px 0 0; background: none; border: 0; color: var(--muted); cursor: pointer; border-radius: 0; }
  .hl-toast-x:hover { color: var(--text); background: color-mix(in srgb, var(--text-bright) 10%, transparent); }
</style>
