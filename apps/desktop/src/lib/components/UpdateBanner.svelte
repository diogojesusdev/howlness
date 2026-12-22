<script lang="ts">
  import type { DesktopUpdateStatus } from '@howlness/protocol';
  import { onMount } from 'svelte';
  import { desktop } from '../boot';
  import { store } from '../store.svelte';
  import { updateBannerText } from '../updateBanner';
  import { Button } from '../ui';

  let status = $state<DesktopUpdateStatus | null>(null);
  // "Later" lasts until a different version is pending (or the app restarts).
  let dismissed = $state<string | null>(null);
  let confirming = $state(false);
  let applying = $state(false);
  let failure = $state<string | null>(null);

  const text = $derived(updateBannerText(status, store.runningCount, dismissed));

  onMount(() => {
    const bridge = desktop();
    if (!bridge) return;
    void bridge.updateStatus().then((next) => { status = next; }).catch(() => undefined);
    return bridge.onUpdateStatus((next) => { status = next; });
  });

  async function apply(): Promise<void> {
    // With sessions running the first click only shows what would be interrupted.
    if (text?.warning && !confirming) {
      confirming = true;
      return;
    }
    applying = true;
    failure = null;
    try {
      await desktop()?.applyUpdate();
    } catch (error) {
      applying = false;
      failure = error instanceof Error ? error.message : String(error);
    }
  }

  function later(): void {
    dismissed = status?.pending ?? null;
    confirming = false;
  }
</script>

{#if text}
  <div class="update-banner" role="status">
    <span class="update-title">{text.title}</span>
    {#if confirming && text.warning}<span class="update-warning">{text.warning}</span>{/if}
    {#if failure}<span class="update-warning">{failure}</span>{/if}
    <span class="update-actions">
      <Button variant="primary" size="sm" busy={applying} onclick={apply}>{confirming ? 'Restart anyway' : 'Restart & apply'}</Button>
      <Button quiet size="sm" disabled={applying} onclick={later}>Later</Button>
    </span>
  </div>
{/if}

<style>
  .update-banner {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 6px 14px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    color: var(--text);
    font-size: var(--type-control);
  }
  .update-title { font-weight: 600; }
  .update-warning { color: var(--warn); }
  .update-actions { margin-left: auto; display: inline-flex; gap: 6px; }
</style>
