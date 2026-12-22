<script lang="ts">
/**
 * The row of source tabs above a list of skills, agents or MCP servers (Personal, each plugin, Howlness…). With a filter
 * on, each tab counts what the filter keeps and a tab with nothing left is dimmed, so the filter covers every tab and not
 * only the open one.
 */
import Tab from '../ui/Tab.svelte';

let {
  tabs,
  active,
  filtering = false,
  label,
  onpick,
}: {
  tabs: Array<{ id: string; label: string; count: number }>;
  active: string;
  filtering?: boolean;
  label: string;
  onpick: (id: string) => void;
} = $props();
</script>

<!-- Howlness's own tab always shows, so what ships with howlness is never mistaken for the user's. -->
{#if tabs.length > 1 || tabs.some((tab) => tab.id === 'howlness')}
  <div class="rt" role="tablist" aria-label={label}>
    {#each tabs as tab (tab.id)}
      <Tab variant="sub" class={filtering && tab.count === 0 ? 'rt-none' : ''} selected={active === tab.id} role="tab" aria-selected={active === tab.id} onclick={() => onpick(tab.id)}>
        {tab.label} <span class="subtab-count">{tab.count}</span>
      </Tab>
    {/each}
  </div>
{/if}

<style>
  .rt { display: flex; flex-wrap: wrap; gap: 2px; border-bottom: 1px solid var(--border-strong); }
  .rt :global(.subtab) { padding: 4px 9px; font-size: var(--type-hint); gap: 5px; border-bottom-width: 2px; }
  .rt :global(.subtab-count) { font-size: var(--type-micro); min-width: 0; padding: 0 5px; }
  .rt :global(.rt-none) { opacity: .4; }
</style>
