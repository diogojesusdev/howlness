<script lang="ts">
/**
 * One chapter of the session log (ADR-0067): what the agent did, what it found, and the files it touched in the free
 * space beside the text. Closed it is two lines; its head opens every step. While it runs it shows the newest steps.
 */
import type { Snippet } from 'svelte';
import type { TimelineItem } from '@howlness/protocol';
import { chapterRows, type Chapter } from '../chapters';
import { fmtDuration } from '../format';
import { openInternal } from '../openInternal';
import { changeLabel, fileName, filesOf } from '../stepText';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let { chapter, open, root = '', onToggle, onStep, row }: {
  chapter: Chapter;
  open: boolean;
  root?: string;
  onToggle: () => void;
  /** The reader opened a step of the closed, running chapter: it must not fold away under them when the chapter ends. */
  onStep: () => void;
  row: Snippet<[TimelineItem]>;
} = $props();

const rows = $derived(chapterRows(chapter, open));
const files = $derived(filesOf(chapter.items, root));
/** Files named in the margin before the rest is only counted. */
const CHANGED_MAX = 6;
const READ_MAX = 6;
const more = $derived(Math.max(0, files.changed.length - CHANGED_MAX) + Math.max(0, files.read.length - READ_MAX));
const count = $derived([
  chapter.aside ? '' : `${chapter.steps} step${chapter.steps === 1 ? '' : 's'}`,
  open && !chapter.active && chapter.ms >= 1000 ? fmtDuration(chapter.ms) : '',
].filter(Boolean).join(' · '));
const goTo = (path: string) => openInternal({ kind: 'file', path, from: null, to: null });

function stepClick(event: MouseEvent) {
  if (!open && (event.target as HTMLElement).closest('summary')) onStep();
}
</script>

<section class="hl-chapter" class:active={chapter.active} class:failed={chapter.failed} class:aside={chapter.aside}>
  <div class="hl-chapter-main">
    <button type="button" class="hl-chapter-head" aria-expanded={open} onclick={onToggle}>
      <span class="hl-chapter-mark" role="img" aria-label={chapter.active ? 'Running' : chapter.failed ? 'Ended on a failure' : 'Done'}>
        {#if chapter.active}<Spinner size={12} />
        {:else if chapter.aside}<Icon name="reasoning" size={13} />
        {:else}<Icon name={chapter.failed ? 'x' : 'check'} size={14} />{/if}
      </span>
      <span class="hl-chapter-title" data-find-id={chapter.titleFrom}>{chapter.title}</span>
      <span class="hl-chapter-count">{count}<Icon name={open ? 'chevron-down' : 'chevron-right'} size={13} /></span>
    </button>
    {#if chapter.found}<div class="hl-chapter-found" data-find-id={chapter.foundFrom}>{chapter.found}</div>{/if}
    {#if rows.length}
      <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
      <div class="hl-chapter-steps" onclick={stepClick}>
        {#each rows as item (item.id)}{@render row(item)}{/each}
      </div>
    {/if}
  </div>
  {#if files.changed.length || files.read.length}
    <div class="hl-chapter-side">
      <div class="hl-chapter-files" role="group" aria-label="Files in this chapter">
        {#each files.changed.slice(0, CHANGED_MAX) as file (file.path)}
          <button type="button" class="changed" data-tip={file.path} onclick={() => goTo(file.path)}><span class="name">{fileName(file.path)}</span><span class="delta">{changeLabel(file)}</span></button>
        {/each}
        {#if files.read.length}
          <div class="read">
            {#each files.read.slice(0, READ_MAX) as file, index (file.path)}{index ? ', ' : ''}<button type="button" data-tip={file.path} onclick={() => goTo(file.path)}>{fileName(file.path)}</button>{/each}
          </div>
        {/if}
        {#if more}<div>+{more} more</div>{/if}
      </div>
    </div>
  {/if}
</section>

<style>
  /* The middle column is the prose column of the replies, so the log and the answer share their left edge. */
  .hl-chapter { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, var(--prose-measure)) minmax(0, 1fr); margin-top: 8px; }
  .hl-chapter-main { grid-column: 2; min-width: 0; }
  .hl-chapter-head {
    display: grid; grid-template-columns: 16px minmax(0, 1fr) auto; gap: 0 10px; align-items: start; width: 100%; padding: 0;
    border: 0; background: none; color: var(--text); font: 600 var(--chat-agent-size)/1.45 var(--chat); text-align: left; cursor: pointer;
  }
  .hl-chapter-head:hover .hl-chapter-title { color: var(--text-bright); }
  .hl-chapter-head:focus-visible, .hl-chapter-files button:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
  .hl-chapter-mark { display: grid; place-items: center; height: 22px; color: var(--ok); }
  .active .hl-chapter-mark { color: var(--primary); }
  .failed .hl-chapter-mark { color: var(--error); }
  .hl-chapter-title { min-width: 0; overflow-wrap: anywhere; }
  .hl-chapter-count { display: inline-flex; align-items: center; gap: 4px; height: 22px; color: var(--muted); font: var(--type-hint) var(--sans); white-space: nowrap; }
  .hl-chapter-head:hover .hl-chapter-count { color: var(--text); }
  .aside .hl-chapter-head { color: var(--muted); font: var(--type-hint)/1.8 var(--sans); }
  .aside .hl-chapter-mark { color: var(--muted); }
  .hl-chapter-found { margin-left: 26px; color: var(--muted); font: var(--chat-agent-size)/1.5 var(--chat); overflow-wrap: anywhere; }
  .hl-chapter-steps { display: grid; grid-template-columns: minmax(0, 1fr); margin: 3px 0 0 26px; }
  .hl-chapter-steps :global(.hl-msg-copilot .hl-prose) { font-size: var(--type-control); color: var(--muted); }
  /* The files need room beside the text: the side column measures itself, and a narrow one shows nothing. The right
     padding keeps clear of the prompt rail. */
  .hl-chapter-side { grid-column: 3; min-width: 0; container-type: inline-size; }
  .hl-chapter-files { display: none; padding: 2px 30px 0 28px; color: var(--muted); font: var(--type-hint)/1.7 var(--sans); }
  @container (min-width: 170px) { .hl-chapter-files { display: block; } }
  .hl-chapter-files button { max-width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .hl-chapter-files button:hover { color: var(--accent); }
  .hl-chapter-files .changed { display: flex; gap: 6px; color: var(--text); }
  .hl-chapter-files .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-chapter-files .delta { flex: none; color: var(--ok); }
  .hl-chapter-files .read { overflow-wrap: anywhere; }
</style>
