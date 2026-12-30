<script lang="ts">
/**
 * What a workspace, or the whole app, spent on the selected backend: the total of a period, a chart to pick any part of
 * it, and the sessions, kinds of work and models it went to, each with what it was paid for (docs/COST-METRICS.md).
 */
import type { CostGroup, CostRow, CostSummary } from '@howlness/protocol';
import { costs, reader } from '../../costs/costs.svelte';
import { partSegments } from '../../costs/parts';
import { axisText, perTurn, periodText, rangeText, rowsIn, total, type Bars } from '../../costs/period';
import { fmtUsdCents } from '../../format';
import { store } from '../../store.svelte';
import { BACKEND_LABELS } from '../../todaySpend';
import Button from '../../ui/Button.svelte';
import EmptyState from '../../ui/EmptyState.svelte';
import Loading from '../../ui/Loading.svelte';
import Segmented from '../../ui/Segmented.svelte';
import StackBar from '../../ui/StackBar.svelte';
import TimeChart from '../../ui/TimeChart.svelte';
import CostPeriod from './CostPeriod.svelte';
import PartLegend from './PartLegend.svelte';

/** Without a workspace: the whole app. */
let { scopeId = null }: { scopeId?: string | null } = $props();

const ROWS = 10;
type Grouping = Extract<CostGroup, 'workspaces' | 'sessions' | 'kinds' | 'models'>;
const HEADS: Record<Grouping, { label: string; column: string }> = {
  workspaces: { label: 'Workspaces', column: 'Workspace' },
  sessions: { label: 'Sessions', column: 'Session' },
  kinds: { label: 'Kind of work', column: 'Kind of work' },
  models: { label: 'Models', column: 'Model and effort' },
};
let chosen = $state<Grouping | null>(null);
const groupings = $derived<Grouping[]>(scopeId === null ? ['workspaces', 'sessions', 'kinds', 'models'] : ['sessions', 'kinds', 'models']);
const grouping = $derived(chosen && groupings.includes(chosen) ? chosen : groupings[0]!);
let all = $state(false);
let pointed = $state<CostRow | null>(null);

const costsRead = reader<CostSummary>(
  () => `${store.backend}|${scopeId ?? ''}|${costs.span.from}|${costs.span.to}|${costs.revision}`,
  () => costs.summary(scopeId),
);
const summary = $derived(costsRead.value);
/** An older answer stays on screen while the next one loads, but the picked bars are not its bars. */
const bars = $derived<Bars | null>(summary && summary.from === costs.span.from && summary.to === costs.span.to ? costs.bars : null);
const sum = $derived(summary ? total(summary.total, bars) : null);
const rows = $derived(summary ? rowsIn(summary.groups[grouping], bars) : []);
const shown = $derived(all ? rows : rows.slice(0, ROWS));
const highest = $derived(rows[0]?.sum.cost ?? 0);
const own = $derived(summary ? total(summary.own, bars).cost : 0);
const wasted = $derived(summary ? total(summary.wasted, bars).cost : 0);

const partText = $derived(`Part of the total: ${[
  own >= 0.005 ? `${fmtUsdCents(own)} for howlness's own calls` : '',
  wasted >= 0.005 ? `${fmtUsdCents(wasted)} in turns that failed or were stopped` : '',
].filter(Boolean).join(', ')}.`);

const beforeText = $derived.by(() => {
  if (!summary) return '';
  if (!summary.before.complete) return 'No full period before this to compare with';
  const before = summary.before.bars.slice(bars?.[0] ?? 0, bars ? bars[1] + 1 : undefined).reduce((all, value) => all + value, 0);
  if (before < 0.005) return 'Nothing spent in the period before';
  const by = sum!.cost - before;
  return Math.abs(by) < 0.005 ? 'The same as the period before' : `${fmtUsdCents(Math.abs(by))} ${by > 0 ? 'more' : 'less'} than the period before`;
});

const timeBars = $derived((summary?.bars ?? []).map((bar, index) => ({
  value: bar.cost,
  axis: axisText(bar.from, index, summary!.bars.length, summary!.bucket),
  before: summary!.before.complete ? summary!.before.bars[index] : undefined,
})));
const startBar = $derived(summary?.since && summary.since > summary.from ? summary.bars.findIndex((bar) => summary!.since! < bar.to) : -1);
const highlight = $derived.by(() => {
  if (!pointed || !summary) return null;
  const values = summary.bars.map(() => 0);
  for (const cell of pointed.cells) values[cell.bar] = cell.cost;
  return values;
});

function describe(first: number, last: number): string[] {
  const span = summary!;
  const part = total(span.total, [first, last]);
  const main = rowsIn(span.groups[grouping], [first, last])[0];
  return [
    rangeText(span.bars[first]!.from, span.bars[last]!.to),
    `${fmtUsdCents(part.cost)} · ${part.turns} turn${part.turns === 1 ? '' : 's'}`,
    ...(main && part.cost > 0 ? [`Mostly ${main.row.name}`] : []),
  ];
}

function zoom(): void {
  if (!summary || !bars) return;
  costs.dates(...costs.range(summary));
}

/** What a row opens: the session itself, or that workspace's own Cost view. */
function opens(row: CostRow): (() => void) | null {
  if (grouping === 'sessions') {
    const session = row.open ? store.session(row.id) : null;
    if (!session) return null;
    return () => { store.tab = 'workspace'; store.scopeView = 'sessions'; void store.openSession(session.scopeId, session.id); };
  }
  if (grouping === 'workspaces' && store.scope(row.id)) {
    return () => { store.tab = 'workspace'; void store.selectScope(row.id).then(() => store.pickScopeView('cost')); };
  }
  return null;
}
</script>

<div class="cost-view">
  <CostPeriod {summary} chart>
    <Button variant="primary" icon="sparkles" title="Starts a new session with a prompt you can change before you send it"
      onclick={() => costs.review(scopeId === null ? 'app' : 'workspace', scopeId, costs.range(summary))}>Review costs with AI</Button>
  </CostPeriod>

  {#if costsRead.error}
    <div class="cost-error" role="alert"><span class="ws-err small">{costsRead.error}</span><Button size="sm" action="refresh" onclick={() => costsRead.retry()}>Retry</Button></div>
  {/if}
  {#if !summary}
    {#if !costsRead.error}<Loading what="costs" center />{/if}
  {:else if summary.since === null}
    <EmptyState icon="coins" title="No costs recorded yet">Every turn on {BACKEND_LABELS[summary.backend]} from now on is recorded here.</EmptyState>
  {:else}
    <div class="cost-total">
      <strong>{fmtUsdCents(sum!.cost)}</strong>
      <div class="cost-facts">
        <span>{bars ? rangeText(...costs.range(summary)) : periodText(costs.period, costs.span)} · {BACKEND_LABELS[summary.backend]}</span>
        <span class="muted">{beforeText}{#if perTurn(sum!) !== null}{` · ${fmtUsdCents(perTurn(sum!)!)} per turn`}{/if}</span>
      </div>
      {#if bars}
        <span class="cost-picked"><Button size="sm" onclick={zoom}>Zoom in</Button><Button size="sm" quiet onclick={() => (costs.bars = null)}>Clear selection</Button></span>
      {/if}
    </div>

    <TimeChart bars={timeBars} selected={bars} onselect={(next) => (costs.bars = next)} onzoom={zoom} {highlight} format={fmtUsdCents} {describe}
      label={`Cost over ${rangeText(summary.from, summary.to)}`} peak={summary.bars.reduce<CostSummary['bars'][number] | null>((best, bar) => (!best || bar.cost > best.cost ? bar : best), null)?.top}
      start={startBar > 0 ? { bar: startBar, text: 'Recording began' } : null} />
    <div class="cost-keys">
      <span><i></i>Cost per {summary.bucket}</span>
      {#if summary.before.complete}<span><u></u>The period before</span>{/if}
      <span>Drag across the chart to pick any time span</span>
    </div>

    <div class="cost-by">
      <Segmented label="Group by" value={grouping} onchange={(next) => { chosen = next; all = false; pointed = null; }} options={groupings.map((value) => ({ value, label: HEADS[value].label }))} />
      <PartLegend />
    </div>
    {#if !rows.length}
      <EmptyState line>Nothing was spent in this time.</EmptyState>
    {:else}
      <div class="cost-rows" class:noted={grouping === 'sessions'} role="table" aria-label={HEADS[grouping].label}>
        <div class="cost-row cost-row-head" role="row">
          <span role="columnheader">{HEADS[grouping].column}</span>
          {#if grouping === 'sessions'}<span class="wide" role="columnheader">Model and effort</span>{/if}
          <span class="num wide" role="columnheader">Turns</span><span class="num wide" role="columnheader">Per turn</span>
          <span role="columnheader" data-tip="Estimated from the length of what was in the context. The cost itself is what the backend reported.">What you paid for</span>
          <span class="num" role="columnheader">Cost</span>
        </div>
        {#each shown as { row, sum: spent } (row.id)}
          {@const open = opens(row)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="cost-row" class:opens={!!open} role="row" tabindex="-1" onpointerenter={() => (pointed = row)} onpointerleave={() => (pointed = null)}
            onclick={() => open?.()} onkeydown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) open?.(); }}>
            <span class="name" role="cell">{#if open}<button type="button" onfocus={() => (pointed = row)} onblur={() => (pointed = null)} onclick={(event) => { event.stopPropagation(); open(); }}>{row.name}</button>{:else}{row.name}{/if}</span>
            {#if grouping === 'sessions'}<span class="wide muted" role="cell">{row.note ?? ''}</span>{/if}
            <span class="num wide muted" role="cell">{spent.turns || ''}</span>
            <span class="num wide muted" role="cell">{perTurn(spent) === null ? '' : fmtUsdCents(perTurn(spent)!)}</span>
            <span role="cell"><StackBar parts={partSegments(spent.parts)} share={highest ? spent.cost / highest : 0} format={fmtUsdCents} label={row.name} /></span>
            <span class="num" role="cell">{fmtUsdCents(spent.cost)}</span>
          </div>
        {/each}
      </div>
      {#if rows.length > ROWS}<Button quiet size="sm" class="cost-more" onclick={() => (all = !all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Button>{/if}
      {#if own >= 0.005 || wasted >= 0.005}
        <p class="cost-note">{partText}</p>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .cost-view { container-type: inline-size; display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; overflow-y: auto; padding: 14px 20px 24px; }
  .cost-view > :global(*) { flex: none; }
  .muted { color: var(--muted); }
  .cost-error { display: flex; align-items: center; gap: 10px; margin-top: 12px; }
  .cost-total { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; margin-top: 16px; }
  .cost-total strong { font-size: calc(var(--type-page) * 1.6); font-weight: 600; line-height: 1.15; font-variant-numeric: tabular-nums; }
  .cost-facts { display: grid; gap: 1px; font-size: var(--type-control); }
  .cost-picked { display: inline-flex; gap: 6px; }
  .cost-keys { display: flex; flex-wrap: wrap; gap: 2px 16px; font-size: var(--type-hint); color: var(--muted); }
  .cost-keys span { display: inline-flex; align-items: center; gap: 6px; }
  .cost-keys i { width: 9px; height: 9px; background: color-mix(in srgb, var(--primary) 62%, transparent); }
  .cost-keys u { width: 12px; height: 2px; background: var(--muted); }
  .cost-by { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; margin: 20px 0 8px; }
  .cost-row { display: grid; grid-template-columns: minmax(120px, 1.5fr) 52px 72px minmax(80px, 1.7fr) 72px; align-items: center; gap: 0 14px; min-height: 34px; padding: 0 6px; border-top: 1px solid var(--hairline); font-size: var(--type-control); }
  .noted .cost-row { grid-template-columns: minmax(120px, 1.5fr) minmax(165px, .8fr) 44px 64px minmax(60px, 1.7fr) 72px; }
  .cost-row > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cost-row-head { min-height: 26px; border-top: 0; font-size: var(--type-hint); color: var(--faint); }
  .cost-row:not(.cost-row-head):hover { background: var(--fill); }
  .cost-row.opens { cursor: pointer; }
  .name button { display: block; max-width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
  .name button:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .cost-view :global(.cost-more) { align-self: flex-start; margin-top: 6px; }
  .cost-note { margin: 12px 0 0; padding: 0 6px; font-size: var(--type-hint); color: var(--muted); }
  @container (max-width: 640px) {
    .cost-row, .noted .cost-row { grid-template-columns: minmax(100px, 1.2fr) minmax(60px, 1fr) 68px; }
    .wide { display: none; }
  }
</style>
