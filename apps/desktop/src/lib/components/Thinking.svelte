<script lang="ts">
/**
 * The agent's reasoning, kept out of the way: one quiet line that names what it
 * is thinking about now, and the full text only when you open it. Streaming
 * reasoning stays closed too, so the answer and the tool calls are what you read.
 */
import { thinkingGist } from '../thinkingSummary';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';

let { text, streaming = false }: { text: string; streaming?: boolean } = $props();

const gist = $derived(thinkingGist(text));
</script>

<details class="hl-think">
  <summary>
    {#if streaming}<Spinner size={10} />{/if}
    <span class="hl-think-label">thinking</span>
    {#if gist.title}<span class="hl-think-title">{gist.title}</span>{/if}
    {#if gist.steps > 1}<span class="hl-think-count">{gist.steps} steps</span>{/if}
  </summary>
  <div class="hl-think-body"><Markdown text={text} {streaming} /></div>
</details>

<style>
  .hl-think { color: var(--muted); font-size: 12px; }
  .hl-think > summary {
    display: flex; align-items: center; gap: 8px; min-width: 0; cursor: pointer;
    padding: 2px 0; list-style: none; font: 11.5px var(--mono);
  }
  .hl-think > summary::-webkit-details-marker { display: none; }
  .hl-think > summary::before { content: '▸'; color: var(--faint); font-size: 10px; }
  .hl-think[open] > summary::before { content: '▾'; }
  .hl-think-label { text-transform: uppercase; letter-spacing: .08em; color: var(--faint); flex: none; }
  .hl-think-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--sans); font-size: 12px; }
  .hl-think-count { flex: none; color: var(--faint); }
  .hl-think > summary:hover .hl-think-title { color: var(--text); }
  .hl-think-body { margin: 4px 0 4px 6px; padding: 4px 10px; border-left: 2px solid var(--border-strong); max-height: 260px; overflow-y: auto; font-size: 12px; opacity: .85; }
</style>
