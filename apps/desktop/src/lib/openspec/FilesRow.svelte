<script lang="ts">
import type { ChangeDetail } from '@howlness/protocol';

/**
 * The files of the change as one folded row, MAI Workstation's FilesRow:
 * "▸ 📄 Files N" opens a row of chips, one per written artifact (the delta
 * specs as one "specs N" chip), then the human summary and any other
 * document of the change. A chip opens the file over the page.
 */
let { detail, onOpen }: { detail: ChangeDetail; onOpen: (id: string) => void } = $props();

let expanded = $state(false);

type Chip = { id: string; label: string; title: string; dir: boolean; note?: string; stale?: boolean };

const chips = $derived.by((): Chip[] => {
  const out: Chip[] = [];
  for (const item of detail.artifacts) {
    if (!item.present) continue;
    const many = item.paths.length > 1;
    out.push({
      id: item.id,
      label: item.id === 'specs' && detail.deltas.length ? `specs ${detail.deltas.length}` : item.id,
      title: `${item.id}: ${item.paths.join(', ')}`,
      dir: many,
    });
  }
  const covered = new Set(detail.artifacts.flatMap((item) => item.paths));
  if (detail.humanSummary?.exists) {
    covered.add(detail.humanSummary.path);
    out.push({
      id: 'summary', label: 'summary', dir: false, stale: detail.humanSummary.stale,
      title: detail.humanSummary.stale ? `${detail.humanSummary.path} (out of date: the artifacts changed after it was written; run Summary again)` : detail.humanSummary.path,
    });
  }
  for (const doc of detail.documents) {
    if (covered.has(doc.path) || (detail.humanSummary?.exists && doc.name === 'summary.md')) continue;
    out.push({ id: doc.path, label: doc.name.replace(/\.md$/, ''), title: doc.path, dir: false });
  }
  return out;
});
</script>

{#if chips.length}
  <div class="ws-files-row">
    <button type="button" class="ws-btn-tiny" aria-expanded={expanded} title={expanded ? 'Hide the files' : 'Show the files of the change'} onclick={() => (expanded = !expanded)}>
      {expanded ? '▾' : '▸'} 📄 Files {chips.length}
    </button>
    {#if expanded}
      <div class="ws-row-items ws-files-items" role="group" aria-label="Change files">
        {#each chips as chip (chip.id)}
          <button type="button" class="ws-action-bubble ws-file-bubble" class:stale={chip.stale} title={chip.title} onclick={() => onOpen(chip.id)}>
            <span aria-hidden="true">{chip.dir ? '▸' : '📄'}</span> {chip.label}{#if chip.stale}<span class="os-chip-note"> out of date</span>{/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>
{/if}
