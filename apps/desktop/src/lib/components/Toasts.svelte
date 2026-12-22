<script lang="ts">
import IconButton from '../ui/IconButton.svelte';
import Button from '../ui/Button.svelte';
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
      {#if toast.action}
        <Button size="sm" class="hl-toast-act" onclick={() => { const act = toast.action!; store.dropToast(toast.id); act.run(); }}>{toast.action.label}</Button>
      {/if}
      <IconButton quiet action="close" label="Dismiss this message" onclick={() => store.dropToast(toast.id)} />
    </div>
  {/each}
</div>

<style>
  .hl-toasts {
    position: fixed;
    right: 14px;
    bottom: 14px;
    z-index: var(--layer-toast);
    display: grid;
    gap: 6px;
    max-width: 420px;
  }
  .hl-toast {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 6px 6px 6px 11px;
    background: var(--surface-panel);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-pop);
    font: var(--type-control)/1.45 var(--sans);
  }
  .hl-toast.error { border-color: var(--error); }
  .hl-toast.warn { border-color: var(--warn); }
  .hl-toast-mark { flex: 0 0 auto; display: inline-flex; align-items: center; color: var(--muted); margin-top: 1px; }
  .hl-toast.error .hl-toast-mark { color: var(--error); }
  .hl-toast.warn .hl-toast-mark { color: var(--warn); }
  .hl-toast-text { flex: 1; overflow-wrap: anywhere; }
</style>
