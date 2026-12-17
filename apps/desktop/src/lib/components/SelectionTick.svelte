<script lang="ts">
import Icon from './Icon.svelte';

/**
 * The session multi-select tick, one control for every place a session is listed (the rail's rows and a lead
 * card's launched rows). It is the *look* only: the row places it in the state mark's slot and does the
 * selecting, so the tick and the hover checkbox next to it are the same square in the same place, and the
 * title never moves when selection mode starts or ends.
 */
let { checked = false }: { checked?: boolean } = $props();
</script>

<span class="sel-tick" class:on={checked} aria-hidden="true">
  {#if checked}<Icon name="check" size={10} stroke={3} />{/if}
</span>

<style>
  /* The same square in both places: 12px in the row's leading slot, filled in the primary colour once ticked. */
  .sel-tick { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 12px; height: 12px; border: 1px solid var(--border-strong); color: var(--surface-panel); }
  .sel-tick.on { background: var(--primary); border-color: var(--primary); }
</style>
