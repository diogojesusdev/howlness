<script lang="ts">
/**
 * The Cost breakdown beside a chat: the session's cost turn by turn, each turn named after what the user asked. The most
 * expensive one is open, with what made it so; any other opens on a click.
 */
import type { SessionCost, SessionTurnCost } from '@howlness/protocol';
import { onMount } from 'svelte';
import { costs, reader } from '../../costs/costs.svelte';
import { HINT_BUTTON, takeHint } from '../../costs/hints';
import { partSegments, toolText } from '../../costs/parts';
import { fmtDuration, fmtTokens, fmtUsdCents } from '../../format';
import { GOTO_ITEM_EVENT } from '../../quoteJump';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import EmptyState from '../../ui/EmptyState.svelte';
import Loading from '../../ui/Loading.svelte';
import StackBar from '../../ui/StackBar.svelte';
import Icon from '../Icon.svelte';
import PartLegend from './PartLegend.svelte';

let { sessionId, visible = true }: { sessionId: string; visible?: boolean } = $props();

let revision = $state(0);
const read = reader<SessionCost>(() => (visible ? `${sessionId}|${revision}` : null), () => costs.session(sessionId));
const cost = $derived(read.value);
const costliest = $derived(cost?.turns.reduce<SessionTurnCost | null>((best, turn) => (!best || turn.cost > best.cost ? turn : best), null) ?? null);
/** The turn the user opened, null for none; until they pick, the most expensive one. */
let picked = $state<string | null | undefined>(undefined);
const open = $derived(picked === undefined ? (cost && cost.turns.length > 1 ? costliest?.id ?? null : cost?.turns[0]?.id ?? null) : picked);
let taken = $state(false);
const hint = $derived(taken ? null : cost?.hint ?? null);

onMount(() => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = store.onEvent((event) => {
    if (event.type !== 'run.end' || event.sessionId !== sessionId) return;
    clearTimeout(timer);
    // The last call of a turn is filed just after the turn ends.
    timer = setTimeout(() => (revision += 1), 800);
  });
  return () => { clearTimeout(timer); stop(); };
});

function facts(turn: SessionTurnCost): string[] {
  const tools = toolText(turn.tools);
  return [
    [`${turn.calls} model call${turn.calls === 1 ? '' : 's'}`, turn.ms === null ? null : fmtDuration(turn.ms), turn.models.join(', ')].filter(Boolean).join(' · '),
    turn.context > turn.contextStart * 1.1 ? `Context grew from ${fmtTokens(turn.contextStart)} to ${fmtTokens(turn.context)}` : turn.context ? `Context ${fmtTokens(turn.context)}` : '',
    tools ? `Most tool output: ${tools}` : '',
    turn.subagents >= 0.005 ? `${fmtUsdCents(turn.subagents)} by sub-agents` : '',
    turn.own >= 0.005 ? `${fmtUsdCents(turn.own)} for howlness's own checks` : '',
    turn.cold ? 'The prompt cache had expired, so the whole context was paid for in full' : '',
    turn.end === 'error' ? 'This turn failed' : turn.end === 'aborted' ? 'This turn was stopped' : '',
  ].filter(Boolean);
}

async function take(): Promise<void> {
  if (!hint) return;
  const now = hint;
  taken = true;
  await takeHint(now, sessionId);
}
</script>

{#snippet advice()}
  {#if hint}
    <div class="advice"><p><Icon name="hint" size={13} /> {hint.text}</p><Button size="sm" onclick={take}>{HINT_BUTTON[hint.kind]}</Button></div>
  {/if}
{/snippet}

<div class="session-cost">
  {#if read.error}<div class="failed" role="alert"><span class="ws-err small">{read.error}</span><Button size="sm" action="refresh" onclick={() => read.retry()}>Retry</Button></div>{/if}
  {#if !cost}
    {#if !read.error}<Loading what="the cost" center />{/if}
  {:else}
    <p class="total"><strong>{fmtUsdCents(cost.total)}</strong> <span>{cost.turns.length ? `in ${cost.turns.length} turn${cost.turns.length === 1 ? '' : 's'}` : ''}</span></p>
    {#if !cost.turns.length}
      <EmptyState line>{cost.other > 0 ? 'This was spent before howlness recorded each turn. The next turns show here.' : 'Nothing spent yet. Each turn shows here with its cost.'}</EmptyState>
    {:else}
      <StackBar parts={partSegments(cost.parts)} format={fmtUsdCents} label="What this session was paid for, estimated" />
      <PartLegend />
      {#if hint && hint.kind !== 'lower-context'}{@render advice()}{/if}
      <ol>
        {#each cost.turns as turn (turn.id)}
          <li class:open={open === turn.id}>
            <button type="button" aria-expanded={open === turn.id} onclick={() => (picked = open === turn.id ? null : turn.id)}>
              <span class="n">{turn.n}</span>
              <span class="what">{turn.prompt || 'A message that is no longer in this conversation'}</span>
              <span class="cost">{fmtUsdCents(turn.cost)}</span>
              <span class="bar"><StackBar size="sm" parts={partSegments(turn.parts)} share={costliest?.cost ? turn.cost / costliest.cost : 0} format={fmtUsdCents} label={`Turn ${turn.n}`} /></span>
            </button>
            {#if open === turn.id}
              <div class="why">
                {#each facts(turn) as fact (fact)}<span>{fact}</span>{/each}
                {#if hint?.kind === 'lower-context' && turn.id === costliest?.id}{@render advice()}{/if}
                {#if turn.itemId}<Button quiet size="sm" onclick={() => window.dispatchEvent(new CustomEvent(GOTO_ITEM_EVENT, { detail: { id: turn.itemId } }))}>Go to this turn</Button>{/if}
              </div>
            {/if}
            {#if turn.compacted}<p class="compacted">Compacted here</p>{/if}
          </li>
        {/each}
      </ol>
      {#if cost.other > 0}<p class="other">{fmtUsdCents(cost.other)} more was spent that no recorded turn explains, such as turns from before howlness recorded them.</p>{/if}
    {/if}
  {/if}
</div>

<style>
  .session-cost { height: 100%; min-height: 0; overflow-y: auto; padding: 12px 14px 20px; font-size: var(--type-control); }
  .failed { display: flex; align-items: center; gap: 10px; }
  .total { margin: 0 0 10px; color: var(--muted); }
  .total strong { font-size: calc(var(--type-page) * 1.4); font-weight: 600; color: var(--text); font-variant-numeric: tabular-nums; }
  .session-cost > :global(.cost-legend) { margin: 8px 0 10px; }
  ol { margin: 0 -14px; padding: 0; list-style: none; }
  li { border-top: 1px solid var(--hairline); }
  li.open { background: var(--fill); }
  li button[aria-expanded] { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: 5px 6px; width: 100%; padding: 8px 14px; border: 0; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
  li button[aria-expanded]:hover { background: var(--fill); }
  li button[aria-expanded]:focus-visible { outline: 1px solid var(--primary); outline-offset: -2px; }
  .n { color: var(--faint); font-variant-numeric: tabular-nums; }
  .what { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cost { font-variant-numeric: tabular-nums; }
  .bar { grid-column: 2 / -1; }
  .why { display: grid; justify-items: start; gap: 3px; padding: 0 14px 10px 40px; color: var(--muted); font-size: var(--type-hint); }
  .why > :global(.ws-btn-quiet) { margin-left: -11px; }
  .advice { display: grid; justify-items: start; gap: 6px; margin: 5px 0; color: var(--text); }
  .advice p { margin: 0; }
  .compacted { margin: 0; padding: 5px 14px 5px 40px; border-top: 1px solid var(--hairline); color: var(--faint); font-size: var(--type-hint); }
  .other { margin: 12px 0 0; color: var(--muted); font-size: var(--type-hint); }
</style>
