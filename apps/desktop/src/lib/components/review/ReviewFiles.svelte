<script lang="ts">
/**
 * The changed files of a listed pull request, inside its card: where the reader is, what is viewed, and where the AI
 * has something to say. Picking a file of a pull request that is not on screen goes there first.
 */
import type { DiffFile, Review } from '@howlness/protocol';
import { desk } from '../../review/desk.svelte';
import { patchMark, SEVERITIES } from '../../review/model';
import Icon from '../Icon.svelte';

let { review }: { review: Review } = $props();

const current = $derived(review.id === desk.review?.id);
const files = $derived(desk.filesOf(review.id));
const isViewed = (file: DiffFile) => review.viewed?.[file.path] === patchMark(file.patch);
const viewedCount = $derived(files.filter(isViewed).length);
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
    <p class="rv-files-count rv-quiet"><span>{files.length} {files.length === 1 ? 'file' : 'files'}</span><span data-tip="Files you marked as viewed">{viewedCount} viewed</span></p>
    {#each files as file (file.path)}
      {@const slash = file.path.lastIndexOf('/') + 1}
      {@const mark = open.get(file.path)}
      <button type="button" class="rv-file-row" class:on={current && desk.currentFile === file.path} class:viewed={isViewed(file)} data-tip={file.path} onclick={() => go(file.path)}>
        <span class="rv-tick">{#if isViewed(file)}<Icon name="check" size={12} />{/if}</span>
        <span class="rv-path"><span class="rv-base">{file.path.slice(slash)}</span> <span class="rv-dir">{file.path.slice(0, slash).replace(/\/$/, '')}</span></span>
        {#if mark}<span class={`rv-dot sev-${mark.severity}`} data-tip={`${mark.count} finding${mark.count === 1 ? '' : 's'} to check`}>{mark.count}</span>{/if}
      </button>
    {/each}
  </section>
{/if}
