<script lang="ts">
  import { CONTEXT_LINES, highlightLines, type Snippet } from '../fileSnippet';
  import Markdown from './Markdown.svelte';
  import { fileFind } from '../fileFind.svelte';

  /**
   * The lines of a read snippet, numbered and highlighted; `limit` shows the first lines and says how many more there
   * are. A markdown file is shown rendered, as it reads, not as its source. The lines the link named are marked, and the
   * lines around them are quiet context: the hover card passes `onMoreAbove`/`onMoreBelow`/`onCollapse` for its own way
   * in and out of that context, and every other caller shows its range as it is.
   */
  let {
    snippet,
    limit = null,
    onMoreAbove = null,
    onMoreBelow = null,
    onCollapse = null,
  }: {
    snippet: Extract<Snippet, { status: 'ok' }>;
    limit?: number | null;
    onMoreAbove?: (() => void) | null;
    onMoreBelow?: (() => void) | null;
    onCollapse?: (() => void) | null;
  } = $props();

  let finding = $state(false);
  $effect(() => { void snippet.path; void snippet.from; finding = false; });
  const shown = $derived(limit && !finding ? snippet.lines.slice(0, limit) : snippet.lines);
  const markdown = $derived(/\.(md|markdown|mdx)$/i.test(snippet.path));
  const html = $derived(markdown ? [] : highlightLines(shown, snippet.path));
  const more = $derived(snippet.lines.length - shown.length);
  /** The referenced lines are the ones the reader came for; the rest of the window is context around them. */
  const referenced = $derived(snippet.referenced);
  /**
   * The window carries context around the linked lines: the mark is what tells them apart. A snippet that is only the
   * linked lines (an inline code block, a card collapsed back) has nothing to tell apart, so it is not tinted.
   */
  const wider = $derived(snippet.from < referenced.from || snippet.to > referenced.to);
  const isLinked = (line: number) => wider && line >= referenced.from && line <= referenced.to;
  /** How many lines one more press reveals on each side, and zero when that side has reached the file's edge. */
  const hiddenAbove = $derived(onMoreAbove && snippet.from > 1 ? Math.min(CONTEXT_LINES, snippet.from - 1) : 0);
  const hiddenBelow = $derived(onMoreBelow && snippet.to < snippet.total ? Math.min(CONTEXT_LINES, snippet.total - snippet.to) : 0);
</script>

<div class="fs" class:hljs={!markdown} class:hl-syntax={!markdown} class:fs-md={markdown} use:fileFind={{ key: `${snippet.path}:${snippet.from}`, onopen: () => (finding = true) }}>
  {#if hiddenAbove > 0}
    <button type="button" class="fs-widen" onclick={() => onMoreAbove?.()}>
      Show {hiddenAbove} more line{hiddenAbove === 1 ? '' : 's'} above
    </button>
  {/if}
  {#if markdown}
    <div class="fs-prose"><Markdown text={shown.join('\n')} /></div>
  {:else}
    {#each html as line, index (index)}
      {@const number = snippet.from + index}
      <div class="fs-row" class:fs-linked={isLinked(number)}><span class="fs-n">{number}</span><span class="fs-t">{@html line || ' '}</span></div>
    {/each}
  {/if}
  {#if hiddenBelow > 0}
    <button type="button" class="fs-widen" onclick={() => onMoreBelow?.()}>
      Show {hiddenBelow} more line{hiddenBelow === 1 ? '' : 's'} below
    </button>
  {/if}
  {#if onCollapse && wider}
    <button type="button" class="fs-widen" onclick={() => onCollapse?.()}>Show fewer lines</button>
  {/if}
  {#if more > 0}<div class="fs-more">{more} more line{more === 1 ? '' : 's'}</div>{/if}
  {#if snippet.clamped}<div class="fs-more">The range runs past the end: the file has {snippet.total} lines.</div>{/if}
</div>

<style>
  .fs { overflow: auto; background: var(--surface-sunken); font: 12px/1.5 var(--mono); color: var(--text); max-height: 100%; }
  .fs.fs-md { font: 12.5px/1.5 var(--field, var(--sans)); }
  .fs-prose { padding: 6px 12px; }
  .fs-prose :global(.hl-prose > :first-child) { margin-top: 0; }
  .fs-prose :global(.hl-prose > :last-child) { margin-bottom: 0; }
  .fs-row { display: flex; min-width: max-content; }
  .fs-n { flex: none; width: 38px; padding: 0 8px 0 4px; text-align: right; color: var(--faint); user-select: none; background: color-mix(in srgb, var(--black) 18%, transparent); }
  .fs-t { white-space: pre; padding: 0 10px; tab-size: 2; }
  /* The lines the link named: one wash across the row, its number the same colour as the code. */
  .fs-linked { background: var(--surface-highlight); }
  .fs-linked .fs-n { color: var(--text); }
  /* The card's way in and out of more context, and the count of what is left: one quiet line above or below the code. */
  .fs-widen { display: flex; align-items: center; width: 100%; padding: 2px 10px; border: 0; border-top: 1px solid var(--border); background: transparent; color: var(--muted); cursor: pointer; text-align: left; }
  .fs-widen:hover { color: var(--text); background: var(--surface-hover); }
  .fs-widen, .fs-more { font: 11px var(--mono); }
  .fs-more { padding: 2px 10px; color: var(--faint); border-top: 1px solid var(--border); }
</style>
