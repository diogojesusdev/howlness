<script lang="ts">
  import { orchestrationPattern, orchestrationPatternExplanation } from '@howlness/protocol';
  import type { RichBlock } from '../../rich';
  import Icon from '../Icon.svelte';
  import type { ReplyTail } from '../../replyTime';
  import RichTime from './RichTime.svelte';

  /** The orchestration pattern a reply proposes: the catalog's title and one-line summary, the agent's own reason for
   *  this task, and the full deterministic explanation (what, when it fits, cost, how to run it) in the app's tooltip on
   *  hover or keyboard focus. An unknown or missing id never reaches this card: `parseRich` keeps it as plain code/text. */
  let { block, tail = null }: { block: RichBlock; tail?: ReplyTail | null } = $props();

  const pattern = $derived(orchestrationPattern(block.meta.pattern));
  const why = $derived((block.meta.why ?? '').trim());
  const body = $derived(block.body.trim());
  const reason = $derived(why || body);
  const detail = $derived(why && body ? body : '');
  const explanation = $derived(pattern ? orchestrationPatternExplanation(pattern) : '');
</script>

{#if pattern}
  <!-- tabindex makes the card the keyboard target for the same tooltip the pointer gets (the app's Tooltip listens to focusin). -->
  <div class="rich rich-approach" tabindex="0" role="note" aria-label={`${pattern.title}: ${pattern.what}`}
    data-tip={explanation} data-tip-immediate>
    <div class="rich-head">
      <span class="rich-head-ico" aria-hidden="true"><Icon name="workflow" size={13} /></span>
      <span class="rich-title">{pattern.title}</span>
      <span class="rich-id">{pattern.id}</span>
      <RichTime {tail} />
    </div>
    <div class="rich-body approach-body">
      <p class="approach-what">{pattern.what}</p>
      {#if reason}<p class="approach-why"><span class="approach-label">Why here:</span> {reason}</p>{/if}
      {#if detail}<p class="approach-detail">{detail}</p>{/if}
    </div>
  </div>
{/if}

<style>
  .rich-approach:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
  .approach-body { display: grid; gap: 3px; }
  .approach-what, .approach-why, .approach-detail { margin: 0; overflow-wrap: anywhere; }
  .approach-what { color: var(--text); }
  .approach-why { color: var(--text); white-space: pre-wrap; }
  .approach-label { color: var(--muted); font-family: var(--sans); }
  .approach-detail { color: var(--muted); white-space: pre-wrap; }
</style>
