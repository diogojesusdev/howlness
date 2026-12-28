<script lang="ts">
/**
 * One changed file in the continuous diff: a header that stays in view while its lines scroll, the lines, and under
 * them what the AI and the people said. It is drawn when it comes near the screen, so a big pull request opens at once.
 */
import type { DiffFile } from '@howlness/protocol';
import { api } from '../../api';
import { highlightDiff, type DiffRow } from '../../fileDiff';
import { desk } from '../../review/desk.svelte';
import { fileChange, fileRows, inDiff, placeInline, type InlineItem, type LineRange } from '../../review/model';
import { githubBlobUrl } from '../../reviewLinks';
import { openExternal } from '../../shell';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import Chip from '../../ui/Chip.svelte';
import IconButton from '../../ui/IconButton.svelte';
import { orderTip } from '../../review/fileTree';
import Icon from '../Icon.svelte';
import CommentBox from './CommentBox.svelte';
import DraftCard from './DraftCard.svelte';
import FindingCard from './FindingCard.svelte';
import ThreadCard from './ThreadCard.svelte';

/** `selection`: the lines of this file under the user's text selection, when they are more than one. */
let { file, selection = null }: { file: DiffFile; selection?: LineRange | null } = $props();

let near = $state(false);
/** The lines the user unfolded around the hunks. */
let shown = $state<LineRange[]>([]);
/** The first line of a range being picked by dragging over the line numbers. */
let anchor = $state<number | null>(null);
let hover = $state<number | null>(null);
/** The line under the pointer: its number shows that it takes a comment. */
let over = $state<number | null>(null);

const folded = $derived(desk.isFolded(file));
const viewed = $derived(desk.isViewed(file));
const drawn = $derived(near || desk.currentFile === file.path);
const change = $derived(fileChange(file.patch));
const slash = $derived(file.path.lastIndexOf('/') + 1);
const items = $derived<InlineItem[]>([
  ...desk.findings.filter((finding) => finding.file === file.path).map((finding) => ({ kind: 'finding' as const, key: `f:${finding.id}`, finding })),
  ...(desk.threads ?? []).filter((thread) => thread.path === file.path).map((thread) => ({ kind: 'thread' as const, key: `t:${thread.id}`, thread })),
  ...store.drafts.filter((draft) => draft.path === file.path && !draft.findingId && !draft.inReplyTo).map((draft) => ({ kind: 'draft' as const, key: `d:${draft.id}`, draft })),
]);
const base = $derived(fileRows(file.patch));
/** Lines outside the diff that something is about: they are shown with a few lines around them. */
const peek = $derived(desk.peek?.path === file.path ? desk.peek : null);
const wanted = $derived([
  ...items.map((item) => (item.kind === 'finding' ? item.finding : item.kind === 'draft' ? item.draft : null)),
  peek && { line: peek.to, startLine: peek.from },
].flatMap((at): LineRange[] => (!at?.line || at.line < 1 || inDiff(base, at.line) ? [] : [[Math.max(1, (at.startLine ?? at.line) - 3), at.line + 3]])));
const source = $derived(desk.source(file.path));
const rows = $derived(source ? fileRows(file.patch, source, [...wanted, ...shown]) : base);
const html = $derived(drawn && !folded ? highlightDiff(rows.map((row): DiffRow => (row.kind === 'gap' ? { kind: 'hunk', text: row.label } : row)), file.path) : []);
const placed = $derived(placeInline(rows, items));
/** The lines a finding is about, tinted by its severity while it is still open. */
const marked = $derived.by(() => {
  const lines = new Set<number>();
  for (const finding of desk.findings) {
    if (finding.file !== file.path || !finding.line || desk.standings.get(finding.id) !== 'open') continue;
    for (let line = finding.startLine ?? finding.line; line <= finding.line; line += 1) lines.add(line);
  }
  return lines;
});
const line = $derived(desk.line?.path === file.path ? desk.line : null);
const picking = $derived<LineRange | null>(anchor !== null && hover !== null ? [Math.min(anchor, hover), Math.max(anchor, hover)]
  : line ? [line.startLine ?? line.line, line.line] : peek ? [peek.from, peek.to] : null);
const outside = $derived(!!line && !inDiff(base, line.line));

$effect(() => {
  if (drawn && !folded && wanted.length && !source) void desk.loadSource(file.path);
});

function watch(node: HTMLElement) {
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    near = true;
    observer.disconnect();
  }, { root: node.closest('.rv-scroll'), rootMargin: '1200px 0px' });
  observer.observe(node);
  return { destroy: () => observer.disconnect() };
}

async function show(from: number, to: number | null): Promise<void> {
  if (await desk.loadSource(file.path)) shown = [...shown, [from, to ?? Number.MAX_SAFE_INTEGER]];
}

function release(): void {
  if (anchor === null) return;
  const from = Math.min(anchor, hover ?? anchor);
  const to = Math.max(anchor, hover ?? anchor);
  anchor = null;
  pick(from, to);
}

/** Opens the comment box on these lines. */
function pick(from: number, to: number): void {
  const same = line && line.line === to && (line.startLine ?? line.line) === from;
  // Words already typed move to the newly picked lines; picking the same ones again closes an empty box.
  if (same && !line.body.trim()) desk.line = null;
  else desk.line = { path: file.path, line: to, startLine: from < to ? from : null, body: desk.line?.path === file.path ? desk.line.body : '' };
}

/** A press on a line number: inside selected code it comments on the selection, else it starts a drag. */
function press(event: PointerEvent, number: number): void {
  if (event.button !== 0) return;
  event.preventDefault();
  if (selection && number >= selection[0] && number <= selection[1]) {
    const [from, to] = selection;
    window.getSelection()?.removeAllRanges();
    if (!(line && line.line === to && line.startLine === from)) pick(from, to);
    return;
  }
  anchor = number;
  hover = number;
}

function askLines(): void {
  if (!line) return;
  const from = line.startLine ?? line.line;
  const code = rows.flatMap((row) => (row.kind !== 'gap' && row.newLine && row.newLine >= from && row.newLine <= line.line ? [row.text] : []));
  desk.askLines(file.path, from, line.line, code.join('\n'));
  desk.line = null;
}

const openCode = () => desk.act('open-code', () => api.post(`/api/reviews/${desk.review!.id}/open`, { target: 'vscode', file: file.path, sha: desk.review!.headSha }));
const blob = $derived(desk.review ? githubBlobUrl(desk.review, desk.review.headSha, file.path) : null);
</script>

<svelte:window onpointerup={release} />

{#snippet card(item: InlineItem)}
  {#if item.kind === 'finding'}<FindingCard finding={item.finding} />
  {:else if item.kind === 'thread'}<ThreadCard thread={item.thread} />
  {:else}<DraftCard draft={item.draft} />{/if}
{/snippet}

<section class="rv-file" class:folded class:viewed data-file={file.path} aria-label={`Changes in ${file.path}`} use:watch>
  <header class="rv-file-head">
    <button type="button" class="rv-file-name" aria-expanded={!folded} data-tip={change?.from ? `Renamed from ${change.from}` : file.path} onclick={() => (desk.local.folded[file.path] = !folded)}>
      <Icon name={folded ? 'chevron-right' : 'chevron-down'} size={13} />
      <span class="rv-path"><span class="rv-dir">{file.path.slice(0, slash)}</span><span class="rv-base">{file.path.slice(slash)}</span></span>
      {#if change}<span class="rv-quiet">{change.word}</span>{/if}
      <span class="rv-stat"><span class="plus">+{file.added}</span> <span class="minus">−{file.removed}</span></span>
    </button>
    {#if file.order && file.order.layer !== null}<Chip variant="count" quiet class="rv-file-layer" title={orderTip(file)}>L{file.order.layer}</Chip>{/if}
    <span class="rv-file-tools">
      <IconButton bare size="sm" action="open-vscode" label="Open this file in VS Code, in a separate copy of the pull request" onclick={openCode} />
      {#if blob}<IconButton bare size="sm" action="open-github" label="Open this file on GitHub" onclick={() => openExternal(blob!)} />{/if}
    </span>
    <label class="rv-viewed"><input type="checkbox" checked={viewed} onchange={(event) => desk.setViewed(file, event.currentTarget.checked)} />Viewed</label>
  </header>
  {#if !folded}
    {#if !drawn}
      <div style={`height:${Math.max(3, base.length) * 20}px`}></div>
    {:else}
      {#if placed.off.length}
        <div class="rv-off" role="group" aria-label="About this file">{#each placed.off as item (item.key)}{@render card(item)}{/each}</div>
      {/if}
      <div class="rv-lines hl-syntax">
        {#each rows as row, index (index)}
          {#if row.kind === 'gap'}
            {@const size = row.to === null ? null : row.to - row.from + 1}
            <div class="rv-gap">
              {#if size !== null && size > 40}
                <IconButton bare size="sm" icon="chevron-down" label="Show 20 more lines below" onclick={() => void show(row.from, row.from + 19)} />
                <IconButton bare size="sm" icon="chevron-up" label="Show 20 more lines above" onclick={() => void show(row.to! - 19, row.to)} />
              {/if}
              <button type="button" class="rv-gap-all" onclick={() => void show(row.from, row.to)}>{size === null ? 'Show the rest of the file' : `Show ${size} unchanged line${size === 1 ? '' : 's'}`}</button>
              {#if row.label}<span class="rv-gap-label">{row.label}</span>{/if}
            </div>
          {:else if row.kind === 'note' || row.kind === 'hunk'}
            <div class="rv-gap"><span class="rv-quiet">{row.text}</span></div>
          {:else}
            {@const number = row.newLine}
            {@const ranged = selection && number !== undefined && number === (over !== null && over >= selection[0] && over <= selection[1] ? over : selection[1]) ? selection : null}
            <!-- The line numbers are the handle of a comment: click one, or drag over several. -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class={`rv-line ${row.kind}`} data-line={number} class:marked={number !== undefined && marked.has(number)}
              class:picked={!!picking && number !== undefined && number >= picking[0] && number <= picking[1]}
              onpointerenter={() => { over = number ?? null; if (anchor !== null && number !== undefined) hover = number; }}
              onpointerleave={() => (over = null)}>
              <span class="rv-num">{row.oldLine ?? ''}</span>
              {#if number !== undefined}
                <button type="button" class="rv-num rv-num-add" class:ranged={!!ranged} tabindex="-1" aria-label={ranged ? `Comment on lines ${ranged[0]}–${ranged[1]}` : `Comment on line ${number}`} data-tip={ranged ? `Add a comment on lines ${ranged[0]}–${ranged[1]}` : 'Add a comment: click, or drag over several lines'} onpointerdown={(event) => press(event, number)}>{#if ranged}<span class="rv-num-range"><Icon name="message-square-plus" size={13} />{ranged[0]}–{ranged[1]}</span>{:else}{#if over === number}<Icon name="message-square-plus" size={13} />{/if}{number}{/if}</button>
              {:else}<span class="rv-num"></span>{/if}
              <span class="rv-sign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}</span>
              <span class="rv-text">{@html html[index] ?? ''}</span>
            </div>
            {#each placed.at.get(index) ?? [] as item (item.key)}<div class="rv-slot">{@render card(item)}</div>{/each}
            {#if line && number === line.line}
              <div class="rv-slot">
                <div class="rv-card is-draft">
                  <div class="rv-card-head"><span class="rv-card-title"><Icon name="pencil" size={13} /><span class="rv-card-name">Comment on {line.startLine ? `lines ${line.startLine}–${line.line}` : `line ${line.line}`}</span>
                    {#if outside}<span class="rv-quiet">Outside the diff: GitHub shows it in the review text</span>{/if}</span></div>
                  <div class="rv-card-body">
                    <CommentBox label="New comment" submit="Add to review" busy={!!desk.busy.line} bind:value={line.body} onsubmit={() => void desk.addLineComment()} oncancel={() => (desk.line = null)}>
                      {#snippet more()}<Button size="sm" quiet action="ask" title="Quotes these lines in the chat, for you to ask about" onclick={askLines}>Ask AI</Button>{/snippet}
                    </CommentBox>
                  </div>
                </div>
              </div>
            {/if}
          {/if}
        {:else}
          <div class="rv-gap"><span class="rv-quiet">No lines changed in this file.</span></div>
        {/each}
      </div>
    {/if}
  {/if}
</section>
