<script lang="ts">
/**
 * The agent's reasoning, kept out of the way: one quiet line that names what it
 * is thinking about now, and the full text only when you open it. Streaming
 * reasoning stays closed too, so the answer and the tool calls are what you read.
 */
import { thinkingGist } from '../thinkingSummary';
import { thoughtFolds } from '../foldState.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';

let { text, streaming = false, id = '' }: { text: string; streaming?: boolean; id?: string } = $props();

const gist = $derived(thinkingGist(text));
/** A short thought is read in place; a long one stays one line until opened. The reader's choice is kept per message. */
const SHORT_THOUGHT = 280;
let local = $state<boolean | undefined>();
const open = $derived(id ? thoughtFolds.isOpen(id, !streaming && text.length <= SHORT_THOUGHT) : (local ?? false));
function toggle(value: boolean) {
  if (id) thoughtFolds.set(id, value);
  else local = value;
}
</script>

<details class="hl-think" {open} ontoggle={(event) => toggle(event.currentTarget.open)}>
  <summary>
    {#if streaming}<Spinner size={10} />{/if}
    <span class="hl-think-label">thinking</span>
    {#if gist.title}<span class="hl-think-title">{gist.title}</span>{/if}
    {#if gist.steps > 1}<span class="hl-think-count">{gist.steps} steps</span>{/if}
  </summary>
  <div class="hl-think-body"><Markdown text={text} {streaming} /></div>
</details>

<style>
  .hl-think { color: var(--faint); font-size: 11px; }
  .hl-think > summary {
    display: flex; align-items: center; gap: 8px; min-width: 0; cursor: pointer;
    padding: 1px 0; list-style: none; font: 11px var(--mono);
  }
  .hl-think > summary::-webkit-details-marker { display: none; }
  .hl-think > summary::before { content: '▸'; color: var(--faint); font-size: 10px; }
  .hl-think[open] > summary::before { content: '▾'; }
  .hl-think-label { text-transform: uppercase; letter-spacing: .08em; color: var(--faint); flex: none; }
  .hl-think-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--sans); font-size: 11px; }
  .hl-think-count { flex: none; color: var(--faint); }
  .hl-think > summary:hover .hl-think-title, .hl-think > summary:hover .hl-think-label { color: var(--muted); }
  .hl-think-body { margin: 2px 0 2px 6px; padding: 2px 10px; border-left: 1px solid var(--border); max-height: 260px; overflow-y: auto; font-size: 11px; line-height: 1.35; color: var(--faint); }
  .hl-think-body :global(.hl-prose) { font-size: 11px; line-height: 1.35; color: inherit; }
  .hl-think-body :global(.hl-prose p), .hl-think-body :global(.hl-prose ul), .hl-think-body :global(.hl-prose ol) { margin-top: 0; margin-bottom: 4px; }
</style>
