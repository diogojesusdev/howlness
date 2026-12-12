<script lang="ts">
  import { highlightLines, type Snippet } from '../fileSnippet';

  /** The lines of a read snippet, numbered and highlighted; `limit` shows the first lines and says how many more there are. */
  let { snippet, limit = null }: { snippet: Extract<Snippet, { status: 'ok' }>; limit?: number | null } = $props();

  const shown = $derived(limit ? snippet.lines.slice(0, limit) : snippet.lines);
  const html = $derived(highlightLines(shown, snippet.path));
  const more = $derived(snippet.lines.length - shown.length);
</script>

<div class="fs hljs">
  {#each html as line, index (index)}
    <div class="fs-row"><span class="fs-n">{snippet.from + index}</span><span class="fs-t">{@html line || ' '}</span></div>
  {/each}
  {#if more > 0}<div class="fs-more">{more} more line{more === 1 ? '' : 's'}</div>{/if}
  {#if snippet.clamped}<div class="fs-more">The range runs past the end: the file has {snippet.total} lines.</div>{/if}
</div>

<style>
  .fs { overflow: auto; background: #17140f; font: 12px/1.5 var(--mono); color: var(--text); max-height: 100%; }
  .fs-row { display: flex; min-width: max-content; }
  .fs-n { flex: none; width: 38px; padding: 0 8px 0 4px; text-align: right; color: var(--faint); user-select: none; background: rgba(0, 0, 0, 0.18); }
  .fs-t { white-space: pre; padding: 0 10px; tab-size: 2; }
  .fs-more { padding: 2px 10px; color: var(--faint); font-size: 11px; border-top: 1px solid var(--border); }
  .fs :global(.hljs-keyword), .fs :global(.hljs-built_in), .fs :global(.hljs-literal), .fs :global(.hljs-selector-tag) { color: #d19a66; }
  .fs :global(.hljs-string), .fs :global(.hljs-regexp) { color: #98c379; }
  .fs :global(.hljs-number), .fs :global(.hljs-symbol), .fs :global(.hljs-bullet) { color: #e5c07b; }
  .fs :global(.hljs-comment), .fs :global(.hljs-quote) { color: #7f7a70; font-style: italic; }
  .fs :global(.hljs-title), .fs :global(.hljs-name), .fs :global(.hljs-section), .fs :global(.hljs-attr), .fs :global(.hljs-attribute), .fs :global(.hljs-property) { color: #61afef; }
  .fs :global(.hljs-type), .fs :global(.hljs-class), .fs :global(.hljs-variable), .fs :global(.hljs-template-variable), .fs :global(.hljs-meta) { color: #c678dd; }
  .fs :global(.hljs-tag), .fs :global(.hljs-selector-class), .fs :global(.hljs-selector-id) { color: #e06c75; }
</style>
