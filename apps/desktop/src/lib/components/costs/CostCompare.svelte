<script lang="ts">
/**
 * Two setups side by side, per turn: which model and effort, context limit or Smart compact setting costs less here.
 * Few turns say little, and harder tasks often get the stronger model, so the page says both.
 */
import type { CostGroup, CostSummary } from '@howlness/protocol';
import { costs, reader } from '../../costs/costs.svelte';
import { PART_INFO, partSegments } from '../../costs/parts';
import { perTurn, rowsIn, type Bars, type Row } from '../../costs/period';
import { fmtDuration, fmtTokens, fmtUsd, fmtUsdCents } from '../../format';
import { store } from '../../store.svelte';
import { COST_PARTS } from '@howlness/protocol';
import Button from '../../ui/Button.svelte';
import EmptyState from '../../ui/EmptyState.svelte';
import Loading from '../../ui/Loading.svelte';
import Segmented from '../../ui/Segmented.svelte';
import Select from '../../ui/Select.svelte';
import StackBar from '../../ui/StackBar.svelte';
import CostPeriod from './CostPeriod.svelte';

/** Fewer turns than this are too few to tell two setups apart. */
const ENOUGH = 10;
type By = Extract<CostGroup, 'models' | 'contexts' | 'smart'>;
const BY: readonly { value: By; label: string }[] = [
  { value: 'models', label: 'Model and effort' }, { value: 'contexts', label: 'Context limit' }, { value: 'smart', label: 'Smart compact' },
];
let by = $state<By>('models');
let workspace = $state('');
let picks = $state<[string | null, string | null]>([null, null]);

const costsRead = reader<CostSummary>(
  () => `${store.backend}|${workspace}|${costs.span.from}|${costs.span.to}|${costs.revision}`,
  () => costs.summary(workspace || null),
);
const summary = $derived(costsRead.value);
const bars = $derived<Bars | null>(summary && summary.from === costs.span.from && summary.to === costs.span.to ? costs.bars : null);
const setups = $derived(summary ? rowsIn(summary.groups[by], bars).filter((item) => item.sum.turns > 0) : []);
/** What was picked while it is there, else the two that cost the most. */
const sides = $derived.by((): [Row | null, Row | null] => {
  const find = (id: string | null) => setups.find((item) => item.row.id === id) ?? null;
  const left = find(picks[0]) ?? setups.find((item) => item.row.id !== picks[1]) ?? null;
  const right = find(picks[1]) ?? setups.find((item) => item.row.id !== left?.row.id) ?? null;
  return [left, right === left ? null : right];
});
const most = $derived(Math.max(...sides.map((side) => (side ? perTurn(side.sum) ?? 0 : 0))));
const workspaces = $derived([{ value: '', label: 'All workspaces' }, ...(store.app?.scopes ?? []).filter((scope) => !scope.background)
  .map((scope) => ({ value: scope.id, label: scope.internal ? 'No workspace' : scope.label }))]);
const options = $derived(setups.map(({ row, sum }) => ({ value: row.id, label: row.name, hint: `${sum.turns} turn${sum.turns === 1 ? '' : 's'}` })));

const verdict = $derived.by(() => {
  const [left, right] = sides;
  if (!left || !right) return null;
  const few = [left, right].filter((side) => side.sum.turns < ENOUGH);
  if (few.length) return `${few.map((side) => side.row.name).join(' and ')} had fewer than ${ENOUGH} turns, too few to compare.`;
  const [low, high] = perTurn(left.sum)! <= perTurn(right.sum)! ? [left, right] : [right, left];
  const less = Math.round((1 - perTurn(low.sum)! / (perTurn(high.sum)! || 1)) * 100);
  const care = by === 'models' ? 'Harder tasks often get the stronger model, so read this as a hint.' : 'The tasks were not the same, so read this as a hint.';
  return less < 5 ? `Both cost about the same per turn here. ${care}` : `${low.row.name} cost ${less}% less per turn here. ${care}`;
});

function facts({ row, sum }: Row): Array<[string, string]> {
  const marks = (row.up ?? 0) + (row.down ?? 0);
  return [
    ['Average context', sum.calls ? fmtTokens(sum.context / sum.calls) : 'Not known'],
    ['Time per turn', sum.timed ? fmtDuration(sum.ms / sum.timed) : 'Not known'],
    ['Model calls per turn', sum.turns ? String(Math.round((sum.calls / sum.turns) * 10) / 10) : 'Not known'],
    ['Failed or stopped', `${Math.round((sum.failed / sum.turns) * 100)}%`],
    ['Thumbs up', marks ? `${Math.round(((row.up ?? 0) / marks) * 100)}% of ${marks} rated` : 'None rated'],
  ];
}
function pick(side: 0 | 1, value: string): void {
  const other = sides[side === 0 ? 1 : 0]?.row.id ?? null;
  // Picking what the other side shows swaps the two.
  const swapped = other === value ? sides[side]?.row.id ?? null : other;
  picks = side === 0 ? [value, swapped] : [swapped, value];
}
</script>

<div class="compare">
  <CostPeriod {summary} />
  <div class="compare-by">
    <Segmented label="Compare by" value={by} onchange={(next) => { by = next; picks = [null, null]; }} options={BY} />
    <span class="grow"></span>
    <Select options={workspaces} value={workspace} onchange={(next) => (workspace = next)} ariaLabel="Workspace" />
  </div>
  {#if costsRead.error}
    <div class="compare-by" role="alert"><span class="ws-err small">{costsRead.error}</span><Button size="sm" action="refresh" onclick={() => costsRead.retry()}>Retry</Button></div>
  {/if}
  {#if !summary}
    {#if !costsRead.error}<Loading what="costs" center />{/if}
  {:else if setups.length < 2}
    <EmptyState icon="coins" title="Nothing to compare yet">{setups.length ? `Every turn in this time used ${by === 'models' ? setups[0]!.row.name : `“${setups[0]!.row.name}”`}. Try another setup, or pick a longer time.` : 'No turns in this time. Pick a longer one.'}</EmptyState>
  {:else}
    <div class="compare-sides">
      {#each sides as side, index (index)}
        {#if side}
          <section class:few={side.sum.turns < ENOUGH} aria-label={side.row.name}>
            <div class="side-head">
              <Select {options} value={side.row.id} onchange={(next) => pick(index as 0 | 1, next)} ariaLabel={index === 0 ? 'First setup' : 'Second setup'} />
              <span class="muted">{side.sum.turns} turn{side.sum.turns === 1 ? '' : 's'}</span>
            </div>
            <p class="figure"><strong>{fmtUsdCents(perTurn(side.sum) ?? 0)}</strong> <span class="muted">per turn</span></p>
            <StackBar parts={partSegments(side.sum.parts.map((value) => value / side.sum.turns))} share={most ? (perTurn(side.sum) ?? 0) / most : 0} format={fmtUsd} label={`${side.row.name}, per turn`} />
            <ul>
              {#each COST_PARTS as part, at (part)}
                <li data-tip={PART_INFO[part].tip}><i style:background={PART_INFO[part].color}></i><span>{PART_INFO[part].label}</span>
                  <span class="muted">{side.sum.cost ? Math.round((side.sum.parts[at]! / side.sum.cost) * 100) : 0}%</span><span>{fmtUsdCents(side.sum.parts[at]! / side.sum.turns)}</span></li>
              {/each}
            </ul>
            <dl>{#each facts(side) as [name, value] (name)}<div><dt>{name}</dt><dd>{value}</dd></div>{/each}</dl>
          </section>
        {/if}
      {/each}
    </div>
    {#if verdict}<p class="verdict">{verdict}</p>{/if}
  {/if}
</div>

<style>
  .compare { container-type: inline-size; min-width: 0; min-height: 0; overflow-y: auto; padding: 14px 20px 24px; }
  .muted { color: var(--muted); }
  .compare-by { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 12px; }
  .compare-sides { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px 48px; margin-top: 18px; }
  section { min-width: 0; font-size: var(--type-control); }
  .few .figure, .few :global(.hl-stack), .few ul, .few dl { opacity: .5; }
  .side-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .figure { margin: 12px 0 8px; }
  .figure strong { font-size: calc(var(--type-page) * 1.4); font-weight: 600; font-variant-numeric: tabular-nums; }
  ul { margin: 10px 0 0; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: 9px minmax(0, 1fr) 44px 60px; align-items: center; gap: 7px; min-height: 22px; font-variant-numeric: tabular-nums; }
  li i { width: 9px; height: 9px; }
  li span:nth-of-type(n + 2) { text-align: right; }
  dl { margin: 10px 0 0; }
  dl div { display: flex; justify-content: space-between; gap: 10px; padding: 6px 0; border-top: 1px solid var(--hairline); }
  dt { color: var(--muted); }
  dd { margin: 0; font-variant-numeric: tabular-nums; }
  .verdict { margin: 16px 0 0; color: var(--muted); font-size: var(--type-control); }
  @container (max-width: 620px) { .compare-sides { grid-template-columns: minmax(0, 1fr); } }
</style>
