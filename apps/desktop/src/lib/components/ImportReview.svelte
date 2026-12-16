<script lang="ts">
import type { BulkOutcome, BulkStatus } from '@howlness/protocol';

let {
  outcomes,
  skipped = [],
  dryRun,
}: {
  outcomes: BulkOutcome[];
  /** Files the browser left out before upload (binary, too large, broken zip). */
  skipped?: string[];
  /** True while this is only a preview. */
  dryRun: boolean;
} = $props();

const wording = $derived<Record<BulkStatus, string>>({
  added: dryRun ? 'new' : 'added',
  replaced: dryRun ? 'will replace' : 'replaced',
  conflict: 'already exists',
  invalid: 'cannot install',
});

const counts = $derived({
  ok: outcomes.filter((entry) => entry.status === 'added' || entry.status === 'replaced').length,
  conflict: outcomes.filter((entry) => entry.status === 'conflict').length,
  invalid: outcomes.filter((entry) => entry.status === 'invalid').length,
});
</script>

<div class="review" aria-label="Import review">
  <p class="small review-sum">
    <strong>{counts.ok}</strong> {dryRun ? 'ready to install' : 'installed'}
    {#if counts.conflict}· <strong>{counts.conflict}</strong> already exist{/if}
    {#if counts.invalid}· <strong>{counts.invalid}</strong> cannot be installed{/if}
    {#if skipped.length}· <strong>{skipped.length}</strong> file{skipped.length === 1 ? '' : 's'} left out{/if}
  </p>
  <div class="review-rows">
    {#each outcomes as outcome, index (`${outcome.name}-${index}`)}
      <div class="review-row" class:bad={outcome.status === 'invalid'} class:warn={outcome.status === 'conflict'}>
        <span class="review-name">{outcome.name}</span>
        <span class="origin-badge" class:ok={outcome.status === 'added' || outcome.status === 'replaced'}>{wording[outcome.status]}</span>
        {#if outcome.files && outcome.files > 1}<span class="ws-faint small">{outcome.files} files</span>{/if}
        <span class="review-detail ws-faint small" title={outcome.error ?? outcome.description}>{outcome.error ?? outcome.description ?? ''}</span>
      </div>
    {/each}
    {#each skipped as line (line)}
      <div class="review-row"><span class="review-name">{line.split(': ')[0]}</span><span class="origin-badge">left out</span><span class="review-detail ws-faint small">{line.split(': ').slice(1).join(': ')}</span></div>
    {/each}
  </div>
</div>

<style>
  .review { display: grid; gap: 6px; }
  .review-sum { margin: 0; }
  .review-rows { display: grid; gap: 3px; max-height: 260px; overflow: auto; }
  .review-row { display: flex; gap: 8px; align-items: baseline; padding: 4px 8px; background: var(--panel); border: 1px solid var(--border); }
  .review-row.bad { border-color: rgba(220, 90, 90, 0.5); }
  .review-row.warn { border-color: color-mix(in srgb, var(--primary) 60%, transparent); }
  .review-name { font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 280px; }
  .review-detail { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .origin-badge { font: 9px var(--mono); text-transform: uppercase; letter-spacing: .05em; color: var(--muted); border: 1px solid var(--border-strong); padding: 1px 5px; }
  .origin-badge.ok { color: var(--accent); border-color: var(--primary); }
</style>
