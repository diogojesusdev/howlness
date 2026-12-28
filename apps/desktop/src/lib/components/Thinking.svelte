<script lang="ts">
/** A thought inside an opened chapter: its first line, dimmed, and the whole of it on a click. */
import { toolFolds } from '../foldState.svelte';
import { markdownPlain } from '../markdownText';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';

let { id, text }: { id: string; text: string } = $props();
const open = $derived(toolFolds.isOpen(id, false));
const first = $derived(markdownPlain(text.slice(0, 600)).split('\n').map((line) => line.trim()).find(Boolean)?.slice(0, 200) ?? 'Reasoning');
</script>

<details class="hl-think" {open} ontoggle={(event) => toolFolds.set(id, event.currentTarget.open)}>
  <summary><Icon name="reasoning" size={13} /><span>{first}</span></summary>
  <div class="hl-think-body"><Markdown {text} history agentLinks /></div>
</details>

<style>
  .hl-think summary { display: flex; align-items: center; gap: 8px; padding: 3px 0; color: var(--muted); font: italic var(--type-control)/1.4 var(--sans); list-style: none; cursor: pointer; }
  .hl-think summary::-webkit-details-marker { display: none; }
  .hl-think summary:hover { color: var(--text); }
  .hl-think summary:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
  .hl-think summary span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-think-body { margin: 2px 0 8px 21px; padding: 8px 10px; background: var(--surface-sunken); }
  .hl-think-body :global(.hl-prose) { font: var(--type-control)/1.5 var(--chat); color: var(--muted); }
</style>
