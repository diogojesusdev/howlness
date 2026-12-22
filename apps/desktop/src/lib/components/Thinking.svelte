<script lang="ts">
/**
 * The agent's reasoning, shown in place as plain quiet text: no header and nothing to open or close. Whether it shows
 * at all is the chat's verbose switch, not this component's business.
 */
import Markdown from './Markdown.svelte';

let { text, streaming = false }: { text: string; streaming?: boolean } = $props();
</script>

<div class="hl-think"><Markdown text={text} {streaming} history agentLinks /></div>

<style>
  /* Session history only (Thinking renders in the chat thread): the same measure as the replies, centred. */
  .hl-think { max-width: var(--prose-measure); margin: 2px auto; padding: 2px 10px; border-left: 1px solid var(--border); font-size: var(--type-hint); line-height: 1.35; color: var(--faint); }
  .hl-think :global(.hl-prose) { font-size: var(--type-hint); line-height: 1.35; color: inherit; }
  .hl-think :global(.hl-prose p), .hl-think :global(.hl-prose ul), .hl-think :global(.hl-prose ol) { margin-top: 0; margin-bottom: 4px; }
  .hl-think :global(.hl-prose > :last-child) { margin-bottom: 0; }
</style>
