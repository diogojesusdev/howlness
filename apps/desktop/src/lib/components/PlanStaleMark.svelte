<script lang="ts">
/**
 * The mark of a plan that is no longer what the session is doing: the session worked (delegated, or ran several tools)
 * while its goal was marked done or blocked, and the engine asked it to rewrite the plan. A quiet amber triangle rather
 * than a word, so it costs no width in the session header's one row or in a rail row; the tooltip says what it means.
 */
import Icon from './Icon.svelte';
import { PLAN_STALE_TITLE } from '../planStale';

let { size = 12 }: { size?: number } = $props();
</script>

<span class="plan-stale" role="img" aria-label={PLAN_STALE_TITLE} title={PLAN_STALE_TITLE}><Icon name="triangle-alert" {size} stroke={2.1} /></span>

<style>
  .plan-stale { flex: none; display: inline-flex; align-items: center; color: var(--warn); }
</style>
