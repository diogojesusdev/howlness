<script lang="ts">
import IconButton from '../ui/IconButton.svelte';
import Button from '../ui/Button.svelte';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
</script>

<div class="hl-toasts" aria-live="polite">
  {#each store.toasts as toast (toast.id)}
    <div
      class="hl-toast {toast.level}"
      role="status"
      onpointerenter={() => store.holdToast(toast.id, true)}
      onpointerleave={() => store.holdToast(toast.id, false)}
      onfocusin={() => store.holdToast(toast.id, true)}
      onfocusout={() => store.holdToast(toast.id, false)}
    >
      <span class="hl-toast-mark">
        <Icon name={toast.level === 'error' ? 'circle-alert' : toast.level === 'warn' ? 'triangle-alert' : 'info'} size={14} />
      </span>
      <div class="hl-toast-body">
        <span class="hl-toast-text" class:title={!!toast.title}>{toast.title ?? toast.text}</span>
        {#if toast.detail}<span class="hl-toast-detail">{toast.detail}</span>{/if}
        {#if toast.session}<span class="hl-toast-session">{toast.session}</span>{/if}
      </div>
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
    width: min(420px, calc(100vw - 28px));
  }
  .hl-toast {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 8px 6px 8px 11px;
    background: var(--surface-panel);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-pop);
    font: var(--type-control)/1.45 var(--sans);
  }
  .hl-toast.error { border-color: var(--error); }
  .hl-toast.warn { border-color: var(--warn); }
  .hl-toast-mark { flex: 0 0 auto; display: inline-flex; align-items: center; color: var(--muted); }
  .hl-toast.error .hl-toast-mark { color: var(--error); }
  .hl-toast.warn .hl-toast-mark { color: var(--warn); }
  .hl-toast-body { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .hl-toast-text { overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 6; line-clamp: 6; overflow: hidden; }
  .hl-toast-text.title { font-weight: 600; -webkit-line-clamp: 2; line-clamp: 2; }
  .hl-toast-detail { color: var(--muted); overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .hl-toast-session { color: var(--faint); font-size: var(--type-hint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
