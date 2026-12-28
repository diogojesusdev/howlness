<script lang="ts">
/** One of howlness's own words where the thing it names is on screen: hovering it says what it means. */
import { TERMS } from '../terms';

let { term, text }: { term: keyof typeof TERMS; text?: string } = $props();
</script>

<span class="hl-term" data-tip={TERMS[term]}>{text ?? term}</span>

<style>
  .hl-term { text-decoration: underline dotted; text-decoration-color: var(--muted); text-underline-offset: 3px; cursor: help; }
</style>
