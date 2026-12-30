<script lang="ts">
/** The colours of "what you paid for"; each name explains itself on hover. */
import { COST_PARTS } from '@howlness/protocol';
import { PART_INFO } from '../../costs/parts';
</script>

<ul class="cost-legend" aria-label="What the colours mean">
  {#each COST_PARTS as part (part)}<li data-tip={PART_INFO[part].tip}><i style:background={PART_INFO[part].color}></i>{PART_INFO[part].label}</li>{/each}
</ul>

<style>
  .cost-legend { display: flex; flex-wrap: wrap; gap: 3px 12px; margin: 0; padding: 0; list-style: none; font-size: var(--type-hint); color: var(--muted); }
  .cost-legend li { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
  .cost-legend i { width: 9px; height: 9px; flex: none; }
</style>
