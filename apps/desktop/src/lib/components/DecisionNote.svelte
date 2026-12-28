<script lang="ts">
/** A choice the agent made on its own, with its reason: the one filled block of the log, so it is found on the way back. */
import type { Decision } from '../agentNotes';
import Icon from './Icon.svelte';

let { decision }: { decision: Decision } = $props();
</script>

<div class="hl-decision" role="note" aria-label="Decision">
  <span class="hl-decision-mark"><Icon name="decision" size={14} /></span>
  <div>
    <div class="hl-decision-title">{decision.title}</div>
    {#if decision.why}<div>{decision.why}</div>{/if}
  </div>
</div>

<style>
  .hl-decision {
    display: grid; grid-template-columns: 14px minmax(0, 1fr); gap: 0 8px; width: 100%; max-width: var(--prose-measure); margin: 10px auto 2px; padding: 9px 13px 10px;
    background: var(--surface-lift); color: var(--text); font: var(--chat-agent-size)/1.5 var(--chat); overflow-wrap: anywhere;
  }
  .hl-decision-mark { display: grid; place-items: center; height: 23px; color: var(--accent); }
  .hl-decision-title { color: var(--text-bright); font-weight: 600; }
</style>
