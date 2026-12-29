<script lang="ts">
/**
 * A message howlness itself put to the agent (not the user, not another session): an agentic hook's follow-up, or the
 * note that a tool call was refused and the agent should take another way. Drawn like a talk between sessions
 * (ADR-0068): the middle column, a 16px mark, the first words on one line, the whole text in a sunken panel on a click.
 */
import { firstWords } from '../agentLanes';
import Button from '../ui/Button.svelte';
import Icon from './Icon.svelte';
import PromptText from './PromptText.svelte';

let { text, from, open = false, nested = false, onToggle, onQuote }: {
  text: string;
  from: 'hook' | 'app';
  open?: boolean;
  nested?: boolean;
  onToggle: () => void;
  onQuote: () => void;
} = $props();

const who = $derived(from === 'hook' ? 'Agentic hook' : 'howlness');
const why = $derived(from === 'hook' ? 'asked the agent to go on' : 'a call was refused, so the agent takes another way');
</script>

<section class="hl-auto" class:nested>
  <div class="hl-auto-main">
    <span class="hl-auto-mark"><Icon name={from === 'hook' ? 'zap' : 'info'} size={14} /></span>
    <div class="hl-auto-body">
      <button type="button" class="hl-auto-head" aria-expanded={open} aria-label={open ? 'Fold the message' : 'Show the whole message'} onclick={onToggle}>
        <span class="hl-auto-line"><span class="hl-auto-who">{who}</span> · {why}</span>
        <span class="hl-auto-chev"><Icon name={open ? 'chevron-down' : 'chevron-right'} size={13} /></span>
      </button>
      {#if !open}
        <button type="button" class="hl-auto-words" aria-label="Show the whole message" onclick={onToggle}>{firstWords(text, 160)}</button>
      {:else}
        <div class="hl-auto-full">
          <PromptText markdown history {text} attachments={[]} />
          <div><Button size="sm" action="quote" onclick={onQuote}>Quote in prompt</Button></div>
        </div>
      {/if}
    </div>
  </div>
</section>

<style>
  /* The same middle column as a chapter, so the log keeps one left edge; inside a chapter it is a plain block. */
  .hl-auto { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, var(--prose-measure)) minmax(0, 1fr); margin-top: 8px; }
  .hl-auto.nested, :global(.hl-chapter-steps) .hl-auto { display: block; margin-top: 2px; }
  .hl-auto-main { grid-column: 2; display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 0 10px; min-width: 0; color: var(--muted); font: var(--type-control)/1.45 var(--sans); }
  .hl-auto-mark { display: grid; place-items: center; height: 22px; }
  .hl-auto-body { min-width: 0; }
  .hl-auto-head { display: grid; grid-template-columns: minmax(0, 1fr) 16px; gap: 0 8px; align-items: center; width: 100%; min-height: 22px; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .hl-auto-line { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-auto-who { color: var(--text); font-weight: 600; }
  .hl-auto-chev { display: grid; place-items: center; }
  .hl-auto-words { display: block; width: 100%; padding: 0; border: 0; background: none; color: var(--faint); font: var(--type-hint)/1.5 var(--sans); text-align: left; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-auto-head:hover, .hl-auto-words:hover { color: var(--text); }
  .hl-auto-head:focus-visible, .hl-auto-words:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
  .hl-auto-full { display: grid; gap: 6px; margin: 6px 0 4px 0; padding: 8px 12px; background: var(--surface-sunken); color: var(--text); font: var(--type-control)/1.5 var(--sans); overflow-wrap: anywhere; }
</style>
