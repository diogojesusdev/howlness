<script lang="ts">
import type { LiveStep } from '../density';
import { fmtDuration } from '../format';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let { steps, earlier, label, elapsedMs }: { steps: LiveStep[]; earlier: number; label: string | null; elapsedMs: number | null } = $props();
</script>

<div class="hl-strip" role="status" aria-live="off">
  {#each steps as step (step.id)}
    <div class="hl-strip-row {step.kind}" title={step.text}>
      <span class="hl-strip-mark">
        {#if step.state === 'running'}<Spinner size={9} />
        {:else if step.state === 'failed'}<Icon name="x" size={11} />
        {:else if step.kind === 'tool'}<Icon name="check" size={11} />{/if}
      </span>
      <span class="hl-strip-kind">{step.kind === 'tool' ? 'tool' : step.kind === 'note' ? 'note' : 'thinking'}</span>
      <span class="hl-strip-text">{step.text}</span>
    </div>
  {/each}
  {#if label || earlier > 0}
    <div class="hl-strip-now">
      {#if label}
        <Spinner size={10} /> <span class="hl-strip-label">{label}…</span>
        {#if elapsedMs !== null}<span class="hl-strip-time">{fmtDuration(elapsedMs)}</span>{/if}
      {/if}
      {#if earlier > 0}<span class="hl-strip-time" title="Earlier steps of this turn are in the thread">+{earlier} earlier</span>{/if}
    </div>
  {/if}
</div>

<style>
  /* No box: the 2px accent bar on the left says this is the turn running, and the rows sit on the chat with nothing
     drawn around them — only a hairline along the top that fades out to the right, the same idiom as the composer's. */
  /* One shrinkable column: the rows' text is nowrap and ellipsizes, so it must not size the strip past the chat pane. */
  .hl-strip { position: relative; display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 1px; padding: 4px 8px; border: 0; border-left: 2px solid var(--primary); background: var(--bg-elev, transparent); font: 11px var(--mono); }
  .hl-strip::before {
    content: ''; position: absolute; top: 0; left: 0; right: 0; height: 1px; pointer-events: none;
    background: linear-gradient(to right, var(--border-strong), transparent 80%);
  }
  .hl-strip-row { display: flex; align-items: center; gap: 7px; min-width: 0; color: var(--muted); }
  .hl-strip-row.thought .hl-strip-text { font-style: italic; }
  .hl-strip-row.failed { color: var(--danger, inherit); }
  .hl-strip-mark { display: inline-flex; width: 12px; justify-content: center; flex: none; color: var(--faint); }
  .hl-strip-kind { flex: none; width: 52px; color: var(--faint); text-transform: uppercase; letter-spacing: .06em; font-size: 9.5px; }
  .hl-strip-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-strip-now { display: flex; align-items: center; gap: 7px; margin-top: 2px; color: var(--text); text-transform: none; }
  .hl-strip-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-strip-time { margin-left: auto; color: var(--faint); white-space: nowrap; }
  .hl-strip-time + .hl-strip-time { margin-left: 8px; }
</style>
