<script lang="ts">
/**
 * The changed files of a listed pull request, inside its card, as a folder tree in the suggested reading order
 * (ADR-0059): where the reader is, what is viewed, where the AI has something to say, and which layer each file is in.
 * Picking a file of a pull request that is not on screen goes there first.
 */
import type { DiffFile, Review } from '@howlness/protocol';
import { desk } from '../../review/desk.svelte';
import { earliestLayer, fileTree, nameParts, orderTip, visibleRows, type FolderNode } from '../../review/fileTree';
import { fileChange, patchMark, SEVERITIES } from '../../review/model';
import Chip from '../../ui/Chip.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Icon from '../Icon.svelte';

let { review }: { review: Review } = $props();

const current = $derived(review.id === desk.review?.id);
const files = $derived(desk.filesOf(review.id));
const tree = $derived(fileTree(files));
/** Layers are only shown when the engine worked them out for this pull request. */
const layered = $derived(files.some((file) => typeof file.order?.layer === 'number'));
const isViewed = (file: DiffFile) => review.viewed?.[file.path] === patchMark(file.patch);
const viewedCount = $derived(files.filter(isViewed).length);
const doneWith = (folder: FolderNode) => folder.files.every(isViewed);
const isFolded = (folder: FolderNode) => desk.dirFolded(review.id, folder.key) ?? doneWith(folder);
const rows = $derived(visibleRows(tree, isFolded));
const CHANGE_LETTER: Record<string, string> = { new: 'A', deleted: 'D', renamed: 'R' };
/** The open findings of each file, by path, the most serious first. Only the pull request on screen knows them. */
const open = $derived.by(() => {
  const map = new Map<string, { count: number; severity: string }>();
  for (const finding of current ? desk.openFindings : []) {
    const at = map.get(finding.file);
    if (!at) map.set(finding.file, { count: 1, severity: finding.severity });
    else {
      at.count += 1;
      if (SEVERITIES.indexOf(finding.severity) < SEVERITIES.indexOf(at.severity as (typeof SEVERITIES)[number])) at.severity = finding.severity;
    }
  }
  return map;
});

function go(path: string): void {
  desk.open(review.id);
  desk.goToFile(path);
}
</script>

{#if files.length}
  <section class="rv-files" aria-label={`Changed files of ${review.repo} #${review.number}`}>
    <p class="rv-files-count rv-quiet">
      <span>{files.length} {files.length === 1 ? 'file' : 'files'}</span>
      <span class="rv-files-viewed">
        <span data-tip="Files you marked as viewed">{viewedCount} viewed</span>
        {#if current && viewedCount < files.length}
          <IconButton bare size="sm" action="next-unviewed" label="Go to the next file you have not viewed" onclick={() => desk.goToNextUnviewed()} />
        {/if}
      </span>
    </p>
    {#each rows as { node, depth } (node.key + (node.kind === 'folder' ? '/' : ''))}
      {#if node.kind === 'folder'}
        {@const folded = isFolded(node)}
        {@const seen = node.files.filter(isViewed).length}
        {@const layer = earliestLayer(node.files)}
        <button type="button" class="rv-file-row rv-folder-row" style:--depth={depth} aria-expanded={!folded} data-tip={node.key}
          onclick={() => desk.foldDir(review.id, node.key, !folded)}>
          <Icon name={folded ? 'chevron-right' : 'chevron-down'} size={12} />
          <span class="rv-path rv-dir">{node.label}</span>
          {#if seen === node.files.length}<span class="rv-tick" data-tip="All viewed"><Icon name="check" size={12} /></span>
          {:else}<span class="rv-progress" data-tip={`${seen} of ${node.files.length} viewed`}>{seen}/{node.files.length}</span>{/if}
          {#if layered}<span class="rv-layer">{#if folded && layer !== null}<Chip variant="count" quiet>L{layer}</Chip>{/if}</span>{/if}
        </button>
      {:else}
        {@const file = node.file}
        {@const mark = open.get(file.path)}
        {@const change = fileChange(file.patch)}
        {@const name = nameParts(file.path)}
        <button type="button" class="rv-file-row" style:--depth={depth} class:on={current && desk.currentFile === file.path} class:viewed={isViewed(file)}
          data-tip={orderTip(file)} onclick={() => go(file.path)}>
          <span class="rv-tick">{#if isViewed(file)}<Icon name="check" size={12} />{/if}</span>
          <span class="rv-path rv-name"><span class="rv-stem">{name.stem}</span><span class="rv-tail">{name.tail}</span></span>
          {#if change}<span class="rv-change" data-tip={change.from ? `Renamed from ${change.from}` : change.word === 'new' ? 'New file' : 'Removed file'}>{CHANGE_LETTER[change.word]}</span>{/if}
          {#if mark}<span class={`rv-dot sev-${mark.severity}`} data-tip={`${mark.count} finding${mark.count === 1 ? '' : 's'} to check`}>{mark.count}</span>{/if}
          {#if layered}<span class="rv-layer">{#if file.order?.layer != null}<Chip variant="count" quiet>L{file.order.layer}</Chip>{/if}</span>{/if}
        </button>
      {/if}
    {/each}
  </section>
{/if}
