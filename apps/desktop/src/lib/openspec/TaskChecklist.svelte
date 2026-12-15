<script lang="ts">
import type { TaskList } from '@howlness/protocol';

/**
 * The task progress of the change, MAI Workstation's TaskChecklist: a count
 * and a bar, read-only (the agent ticks its own lines in tasks.md). Clicking
 * it opens tasks.md. `active` marks it while a session applies the change. Compact: a count and a thin bar, no outline, no percent.
 */
let { list, active = false, onOpen = null }: { list: TaskList; active?: boolean; onOpen?: (() => void) | null } = $props();

const pct = $derived(list.total ? Math.round((list.done / list.total) * 100) : 0);
</script>

{#snippet body()}
  <div class="ws-checklist-head">
    <span class="ws-checklist-title">Tasks</span>
    <span class="ws-checklist-count">{list.done}/{list.total}</span>
  </div>
  <div class="ws-checklist-bar" role="progressbar" aria-label="Tasks" aria-valuemin={0} aria-valuemax={list.total} aria-valuenow={list.done}><span style={`width:${pct}%`}></span></div>
{/snippet}

{#if onOpen}
  <button type="button" class={`ws-checklist clickable os-checklist-btn ${active ? 'active' : ''}`} title="Open tasks.md" onclick={onOpen}>{@render body()}</button>
{:else}
  <div class={`ws-checklist ${active ? 'active' : ''}`}>{@render body()}</div>
{/if}
