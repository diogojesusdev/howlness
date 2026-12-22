<script lang="ts">
import Button from '../ui/Button.svelte';
import Icon from '../components/Icon.svelte';
import type { ChangeDetail } from '@howlness/protocol';
import { reviewedFiles, reviewTitle } from './reviewed.svelte';
import { stageActionLabel } from './stageStyle';

/**
 * The files of the change as one folded row, the legacy tool's FilesRow:
 * "▸ 📄 Files N" opens a row of chips, one per written artifact (the delta
 * specs as one "specs N" chip), then the human summary and any other
 * document of the change. A chip opens the file over the page; its tick is
 * the user's own note that they reviewed it (☐ / ✓ / ↻ changed since).
 */
let { scopeId, detail, onOpen }: { scopeId: string; detail: ChangeDetail; onOpen: (id: string) => void } = $props();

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
      title: detail.humanSummary.stale ? `${detail.humanSummary.path} (out of date: the artifacts changed after it was written; run ${stageActionLabel('Summary')} again)` : detail.humanSummary.path,
    });
  }
  for (const doc of detail.documents) {
    if (covered.has(doc.path) || (detail.humanSummary?.exists && doc.name === 'summary.md')) continue;
    out.push({ id: doc.path, label: doc.name.replace(/\.md$/, ''), title: doc.path, dir: false });
  }
  return out;
});

const marks = $derived(new Map(chips.map((chip) => [chip.id, reviewedFiles.mark(scopeId, detail, chip.id)])));
const reviewedCount = $derived([...marks.values()].filter((mark) => mark === 'reviewed').length);
const changedCount = $derived([...marks.values()].filter((mark) => mark === 'changed').length);
</script>

{#if chips.length}
  <div class="ws-files-row os-files">
    <div class="os-files-head">
      <Button size="sm" quiet aria-expanded={expanded} title={expanded ? 'Hide the artifacts' : 'Show the artifacts of the change'} onclick={() => (expanded = !expanded)}>
        <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={12} /><Icon name="files" size={12} />Artifacts
      </Button>
      <span class="os-files-reviewed" class:done={reviewedCount === chips.length} class:changed={changedCount > 0}
        title={`${reviewedCount} of ${chips.length} files reviewed${changedCount ? `, ${changedCount} changed since you reviewed them` : ''}`}>
        <Icon name="check" size={11} /> {reviewedCount}/{chips.length}{#if changedCount} · <Icon name="circle-alert" size={11} /> {changedCount} changed{/if}
      </span>
    </div>
    {#if expanded}
      <div class="ws-row-items ws-files-items" role="group" aria-label="Change files">
        {#each chips as chip (chip.id)}
          {@const mark = marks.get(chip.id) ?? 'none'}
          <span class="os-file-chip" data-review={mark}>
            <button type="button" class="os-file-tick" aria-pressed={mark === 'reviewed'} title={reviewTitle[mark]}
              aria-label={`${chip.label} reviewed`}
              onclick={() => reviewedFiles.toggle(scopeId, detail, chip.id)}>{#if mark === 'reviewed'}<Icon name="check" size={11} />{:else if mark === 'changed'}<Icon name="circle-alert" size={11} />{/if}</button>
            <button type="button" class="ws-action-bubble ws-file-bubble" class:stale={chip.stale} title={chip.title} onclick={() => onOpen(chip.id)}>
              <Icon name={chip.dir ? 'chevron-right' : 'file-text'} size={11} /> {chip.label}{#if chip.stale}<span class="os-chip-note"> out of date</span>{/if}
            </button>
          </span>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .os-files { padding-left: 0; }
  .os-files-head { display: flex; align-items: center; }
  .os-files-reviewed { margin-left: 6px; font: var(--type-hint) var(--sans); color: var(--faint); }
  .os-files-reviewed.done { color: var(--ok); }
  .os-files-reviewed.changed { color: var(--warn); }
  .os-file-chip { display: inline-flex; align-items: stretch; }
  .os-file-chip .ws-file-bubble { border-top-left-radius: 0; border-bottom-left-radius: 0; }
  .os-file-tick { width: 20px; padding: 0; display: inline-grid; place-items: center; font: var(--type-hint) var(--sans); line-height: 1;
    background: transparent; color: var(--faint); border: 1px solid var(--border-strong); border-right: 0; cursor: pointer; }
  .os-file-tick:hover { color: var(--text); border-color: var(--primary); }
  .os-file-chip[data-review='reviewed'] .os-file-tick { color: var(--ok); border-color: var(--ok); background: rgba(120, 170, 100, 0.12); }
  .os-file-chip[data-review='reviewed'] .ws-file-bubble { color: var(--muted); }
  .os-file-chip[data-review='changed'] .os-file-tick { color: var(--warn); border-color: var(--warn); }
</style>
