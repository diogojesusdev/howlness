<script lang="ts">
import type { DiffFile } from '@howlness/protocol';
import Loading from '../../ui/Loading.svelte';
/** The change, read top to bottom: what the AI makes of it, what its author says, then every file. */
import { desk } from '../../review/desk.svelte';
import { VERDICTS } from '../../review/model';
import { commentRanges, fileTextQuote, selectionQuotes, type PickedLine } from '../../review/selectionQuote';
import Button from '../../ui/Button.svelte';
import Icon from '../Icon.svelte';
import Markdown from '../Markdown.svelte';
import FileView from './FileView.svelte';
import FindingCard from './FindingCard.svelte';

let scroller = $state<HTMLElement | null>(null);
let queued = false;
const run = $derived(desk.run?.state === 'done' ? desk.run : null);
const verdict = $derived(VERDICTS[run?.verdict ?? '']);
const body = $derived(desk.pr?.body.trim() ?? '');
/** Findings about a file the pull request does not change. */
const elsewhere = $derived(desk.files ? desk.findings.filter((finding) => !desk.files!.some((file) => file.path === finding.file)) : []);
/** Runs of files in one folder, in diff order: each is drawn under a band that names the folder. */
const groups = $derived.by(() => {
  const runs: Array<{ dir: string; files: DiffFile[] }> = [];
  for (const file of desk.files ?? []) {
    const dir = file.path.slice(0, Math.max(0, file.path.lastIndexOf('/')));
    const last = runs.at(-1);
    if (last?.dir === dir) last.files.push(file);
    else runs.push({ dir, files: [file] });
  }
  return runs;
});
/** Before an AI review the author's words are the way in; after one its summary is. A long text waits for a click. */
let toggled = $state<Record<string, boolean>>({});
const described = $derived(toggled[desk.review?.id ?? ''] ?? (!run && body.length < 2500));

/** Where "Quote selection" floats over text selected in the files; null when there is none. */
let quoteAt = $state<{ x: number; y: number } | null>(null);

/** The lines of each file that selected code covers: its line numbers offer a comment on all of them. */
let ranges = $state.raw(new Map<string, [number, number]>());

const fileOf = (node: Node): HTMLElement | null => {
  const element = node instanceof Element ? node : node.parentElement;
  return element?.closest('.rv-box') ? null : element?.closest<HTMLElement>('[data-file]') ?? null;
};

/**
 * The selection, when it starts or ends in one of the files: a drag past the edge of the code ends on whatever is
 * beside it, and what it highlighted there still counts.
 */
function selected(box: HTMLElement): Range | null {
  const picked = window.getSelection();
  if (!picked || picked.isCollapsed || picked.rangeCount === 0 || picked.toString().trim().length < 2) return null;
  const range = picked.getRangeAt(0);
  return [range.startContainer, range.endContainer].some((node) => box.contains(node) && fileOf(node)) ? range : null;
}

/** The lines of code the selection touches, each cut to the part of it that is selected. */
function pickedLines(box: HTMLElement, range: Range): PickedLine[] {
  return [...box.querySelectorAll<HTMLElement>('.rv-lines > .rv-line')].filter((row) => range.intersectsNode(row)).map((row) => {
    const part = document.createRange();
    part.selectNodeContents(row.querySelector('.rv-text')!);
    if (part.compareBoundaryPoints(Range.START_TO_START, range) < 0) part.setStart(range.startContainer, range.startOffset);
    if (part.compareBoundaryPoints(Range.END_TO_END, range) > 0) part.setEnd(range.endContainer, range.endOffset);
    return {
      path: fileOf(row)!.dataset.file!,
      kind: row.classList.contains('add') ? 'add' : row.classList.contains('del') ? 'del' : 'ctx',
      oldLine: Number(row.querySelector('.rv-num')?.textContent) || null,
      newLine: Number(row.dataset.line) || null,
      text: part.toString(),
    };
  });
}

function quoteSelection(): void {
  const range = scroller && selected(scroller);
  if (!scroller || !range) return;
  const sha = desk.review?.headSha;
  const code = selectionQuotes(pickedLines(scroller, range), sha);
  const file = fileOf(range.startContainer) ?? fileOf(range.endContainer);
  desk.quoteSelection(code.length ? code : [fileTextQuote(file!.dataset.file!, window.getSelection()!.toString(), sha)]);
  window.getSelection()?.removeAllRanges();
  quoteAt = null;
}

$effect(() => {
  const box = scroller;
  if (!box) return;
  const update = () => {
    const range = selected(box);
    ranges = range ? commentRanges(pickedLines(box, range)) : new Map();
    const rect = range?.getBoundingClientRect();
    const bounds = box.getBoundingClientRect();
    quoteAt = !rect || rect.bottom < bounds.top || rect.top > bounds.bottom ? null : {
      x: Math.max(80, Math.min(window.innerWidth - 80, rect.left + rect.width / 2)),
      y: Math.max(bounds.top + 34, rect.top - 6),
    };
  };
  const dismiss = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !quoteAt) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    quoteAt = null;
  };
  document.addEventListener('selectionchange', update);
  document.addEventListener('keydown', dismiss);
  box.addEventListener('scroll', update);
  window.addEventListener('resize', update);
  return () => {
    document.removeEventListener('selectionchange', update);
    document.removeEventListener('keydown', dismiss);
    box.removeEventListener('scroll', update);
    window.removeEventListener('resize', update);
  };
});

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
    {#each groups as group, index (`${index}:${group.dir}`)}
      {@const slash = group.dir.lastIndexOf('/') + 1}
      {@const seen = group.files.filter((file) => desk.isViewed(file)).length}
      <div class="rv-folder" class:banded={!!group.dir} role="group" aria-label={group.dir || 'Top folder'}>
        {#if group.dir}
          <div class="rv-folder-band">
            <Icon name="folder" size={12} />
            <span class="rv-path"><span class="rv-dir">{group.dir.slice(0, slash)}</span><span class="rv-base">{group.dir.slice(slash)}</span></span>
            <span>{group.files.length === 1 ? '1 file' : `${group.files.length} files`}{seen ? `, ${seen} viewed` : ''}</span>
          </div>
        {/if}
        {#each group.files as file (file.path)}<FileView {file} selection={ranges.get(file.path) ?? null} />{/each}
      </div>
    {:else}<p class="rv-empty">This pull request changes no files.</p>{/each}
  {:else if desk.diffError}
    <div class="rv-empty"><p>Could not load the changes: {desk.diffError}</p><Button size="sm" onclick={() => { desk.diffError = null; void desk.loadDiff(); }}>Try again</Button></div>
  {:else}<Loading what="the changes" />{/if}
</div>
{#if quoteAt}
  <Button class="rv-quote-selection" size="sm" action="quote" style={`left:${quoteAt.x}px; top:${quoteAt.y}px`}
    title="Quote the selected text in the review's chat"
    onmousedown={(event: MouseEvent) => event.preventDefault()} onclick={quoteSelection}>Quote selection</Button>
{/if}
