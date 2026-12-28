<script lang="ts">
import { fmtDuration } from '../format';
import Spinner from './Spinner.svelte';

/** What the agent does this moment, pinned above the composer. The steps themselves are in the thread's running chapter. */
let { thought, label, elapsedMs }: { thought: string; label: string; elapsedMs: number | null } = $props();
</script>

<div class="hl-strip" role="status" aria-live="off">
  <div class="hl-strip-now">
  <Spinner size={10} />
  <span class="hl-strip-label">{label}…</span>
  {#if thought}<span class="hl-strip-thought" data-tip={thought}>{thought}</span>{/if}
  {#if elapsedMs !== null}<span class="hl-strip-time">{fmtDuration(elapsedMs)}</span>{/if}
  </div>
</div>

<style>
  /* No box: the 2px accent bar on the left says this is the turn running. The thought takes the space left:
     it is cut, never wrapped, so it cannot size the strip past the chat pane. */
  .hl-strip {
    display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; padding: 4px 8px;
    border-left: 2px solid var(--primary); color: var(--text); font: var(--type-hint) var(--sans);
  }
  .hl-strip-now { display: flex; align-items: center; gap: 7px; min-width: 0; }
  .hl-strip-label { flex: none; }
  .hl-strip-thought { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-style: italic; }
  .hl-strip-time { margin-left: auto; flex: none; color: var(--faint); white-space: nowrap; font-variant-numeric: tabular-nums; }
</style>
