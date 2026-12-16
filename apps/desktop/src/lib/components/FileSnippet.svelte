<script lang="ts">
  import { highlightLines, type Snippet } from '../fileSnippet';
  import Markdown from './Markdown.svelte';
  import { fileFind } from '../fileFind.svelte';

  /**
   * The lines of a read snippet, numbered and highlighted; `limit` shows the first lines and says how many more there
   * are. A markdown file is shown rendered, as it reads, not as its source.
   */
  let { snippet, limit = null }: { snippet: Extract<Snippet, { status: 'ok' }>; limit?: number | null } = $props();

  let finding = $state(false);
  $effect(() => { void snippet.path; void snippet.from; finding = false; });
  const shown = $derived(limit && !finding ? snippet.lines.slice(0, limit) : snippet.lines);
  const markdown = $derived(/\.(md|markdown|mdx)$/i.test(snippet.path));
  const html = $derived(markdown ? [] : highlightLines(shown, snippet.path));
  const more = $derived(snippet.lines.length - shown.length);
</script>

<div class="fs" class:hljs={!markdown} class:hl-syntax={!markdown} class:fs-md={markdown} use:fileFind={{ key: `${snippet.path}:${snippet.from}`, onopen: () => (finding = true) }}>
  {#if markdown}
    <div class="fs-prose"><Markdown text={shown.join('\n')} /></div>
  {:else}
    {#each html as line, index (index)}
      <div class="fs-row"><span class="fs-n">{snippet.from + index}</span><span class="fs-t">{@html line || ' '}</span></div>
    {/each}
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
  .fs-more { padding: 2px 10px; color: var(--faint); font: 11px var(--mono); border-top: 1px solid var(--border); }
</style>