<script lang="ts">
/** The change, read top to bottom: what the AI makes of it, what its author says, then every file. */
import { desk } from '../../review/desk.svelte';
import { VERDICTS } from '../../review/model';
import Button from '../../ui/Button.svelte';
import Icon from '../Icon.svelte';
import Markdown from '../Markdown.svelte';
import Spinner from '../Spinner.svelte';
import FileView from './FileView.svelte';
import FindingCard from './FindingCard.svelte';

let scroller = $state<HTMLElement | null>(null);
let queued = false;
const run = $derived(desk.run?.state === 'done' ? desk.run : null);
const verdict = $derived(VERDICTS[run?.verdict ?? '']);
const body = $derived(desk.pr?.body.trim() ?? '');
/** Findings about a file the pull request does not change. */
const elsewhere = $derived(desk.files ? desk.findings.filter((finding) => !desk.files!.some((file) => file.path === finding.file)) : []);
/** Before an AI review the author's words are the way in; after one its summary is. A long text waits for a click. */
let toggled = $state<Record<string, boolean>>({});
const described = $derived(toggled[desk.review?.id ?? ''] ?? (!run && body.length < 2500));

/** The file under the header is the one the list marks. */
function follow(): void {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if (!scroller) return;
    const top = scroller.getBoundingClientRect().top + 60;
    let at: string | null = null;
    for (const file of scroller.querySelectorAll<HTMLElement>('[data-file]')) {
      if (file.getBoundingClientRect().top > top) break;
      at = file.dataset.file ?? null;
    }
    desk.currentFile = at;
  });
}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="rv-scroll" role="region" aria-label="Changes" bind:this={scroller} onscroll={follow} onwheel={() => desk.releaseScroll()} onpointerdown={() => desk.releaseScroll()} onkeydown={() => desk.releaseScroll()}>
  {#if run || body}
    <div class="rv-intro">
      {#if run}
        <section aria-label="AI summary">
          <p class="rv-verdict"><Icon name="scan-search" size={13} />{#if verdict}<strong class={verdict.tone}>{verdict.label}</strong>{:else}<strong>AI review done</strong>{/if}
            <span class="rv-quiet">{run.findings?.length ? `${run.findings.length} finding${run.findings.length === 1 ? '' : 's'}` : 'Nothing to raise'}</span></p>
          {#if run.summary}<div class="rv-summary"><Markdown text={run.summary} github /></div>{/if}
        </section>
      {/if}
      {#if body}
        <button type="button" class="rv-more" aria-expanded={described} onclick={() => (toggled[desk.review!.id] = !described)}><Icon name={described ? 'chevron-down' : 'chevron-right'} size={12} />Description by {desk.person(desk.pr?.author)}</button>
        {#if described}<div class="rv-description"><Markdown text={body} github /></div>{/if}
      {/if}
    </div>
  {/if}
  {#if elsewhere.length}
    <div class="rv-off" role="group" aria-label="About files this pull request does not change">
      <p class="rv-note">About files this pull request does not change</p>
      {#each elsewhere as finding (finding.id)}<FindingCard {finding} />{/each}
    </div>
  {/if}
  {#if desk.files}
    {#each desk.files as file (file.path)}<FileView {file} />{:else}<p class="rv-empty">This pull request changes no files.</p>{/each}
  {:else if desk.diffError}
    <div class="rv-empty"><p>Could not load the changes: {desk.diffError}</p><Button size="sm" onclick={() => { desk.diffError = null; void desk.loadDiff(); }}>Try again</Button></div>
  {:else}<p class="rv-empty"><Spinner size={13} /> Loading the changes…</p>{/if}
</div>
