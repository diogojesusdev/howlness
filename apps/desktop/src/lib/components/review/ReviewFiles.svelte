<script lang="ts">
/** The changed files of the pull request: where the reader is, what is viewed, and where the AI has something to say. */
import { desk } from '../../review/desk.svelte';
import { SEVERITIES } from '../../review/model';
import Icon from '../Icon.svelte';

const files = $derived(desk.files ?? []);
/** The open findings of each file, by path, the most serious first. */
const open = $derived.by(() => {
  const map = new Map<string, { count: number; severity: string }>();
  for (const finding of desk.openFindings) {
    const at = map.get(finding.file);
    if (!at) map.set(finding.file, { count: 1, severity: finding.severity });
    else {
      at.count += 1;
      if (SEVERITIES.indexOf(finding.severity) < SEVERITIES.indexOf(at.severity as (typeof SEVERITIES)[number])) at.severity = finding.severity;
    }
  }
  return map;
});
</script>

<section class="rv-files" aria-label="Changed files">
  <h3 class="rv-label"><span>{files.length} {files.length === 1 ? 'file' : 'files'}</span><span class="grow"></span><span data-tip="Files you marked as viewed">{desk.viewedCount} viewed</span></h3>
  <div class="rv-files-list">
    {#each files as file (file.path)}
      {@const slash = file.path.lastIndexOf('/') + 1}
      {@const mark = open.get(file.path)}
      <button type="button" class="rv-file-row" class:on={desk.currentFile === file.path} class:viewed={desk.isViewed(file)} data-tip={file.path} onclick={() => { desk.goToFile(file.path); }}>
        <span class="rv-tick">{#if desk.isViewed(file)}<Icon name="check" size={12} />{/if}</span>
        <span class="rv-path"><span class="rv-base">{file.path.slice(slash)}</span> <span class="rv-dir">{file.path.slice(0, slash).replace(/\/$/, '')}</span></span>
        {#if mark}<span class={`rv-dot sev-${mark.severity}`} data-tip={`${mark.count} finding${mark.count === 1 ? '' : 's'} to check`}>{mark.count}</span>{/if}
      </button>
    {/each}
  </div>
</section>
