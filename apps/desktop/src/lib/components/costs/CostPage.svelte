<script lang="ts">
/** The app's Cost page: every workspace together, two setups side by side, and what howlness itself adds. */
import { costs, type CostTab } from '../../costs/costs.svelte';
import Tab from '../../ui/Tab.svelte';
import CostCompare from './CostCompare.svelte';
import CostInternals from './CostInternals.svelte';
import CostOverview from './CostOverview.svelte';

const TABS: readonly { id: CostTab; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'compare', label: 'Compare' }, { id: 'internals', label: 'howlness internals' },
];
</script>

<div class="cost-page">
  <header><h2>Cost</h2>
    <div class="cost-tabs" role="tablist" aria-label="Cost views">
      {#each TABS as tab (tab.id)}<Tab variant="sub" role="tab" selected={costs.tab === tab.id} aria-selected={costs.tab === tab.id} onclick={() => (costs.tab = tab.id)}>{tab.label}</Tab>{/each}
    </div>
  </header>
  {#if costs.tab === 'compare'}<CostCompare />{:else if costs.tab === 'internals'}<CostInternals />{:else}<CostOverview />{/if}
</div>

<style>
  .cost-page { display: grid; grid-template-rows: auto minmax(0, 1fr); min-width: 0; min-height: 0; height: 100%; width: 100%; max-width: 1280px; margin-inline: auto; }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; padding: 12px 20px 0; }
  h2 { margin: 0; font-size: var(--type-page); }
  .cost-tabs { display: flex; gap: 2px; }
</style>
