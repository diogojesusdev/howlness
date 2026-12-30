<script lang="ts">
/**
 * What howlness and the backend put into every session, and the model calls howlness makes for itself: how large each
 * part is, what carrying it cost in the period, and when its size last changed.
 */
import type { CostInternal, CostInternals } from '@howlness/protocol';
import { costs, reader } from '../../costs/costs.svelte';
import { fmtTokens, fmtUsdCents } from '../../format';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import EmptyState from '../../ui/EmptyState.svelte';
import Loading from '../../ui/Loading.svelte';
import Segmented from '../../ui/Segmented.svelte';
import CostPeriod from './CostPeriod.svelte';

type Kind = 'instructions' | 'definitions' | 'system' | 'own';
const KINDS: Record<Kind, string> = { instructions: 'Instructions', definitions: 'Tool definitions', system: 'System prompt', own: 'Background calls' };
const FILTERS: readonly { value: Kind | 'all'; label: string }[] = [
  { value: 'all', label: 'Everything' }, { value: 'instructions', label: 'Instructions' }, { value: 'definitions', label: 'Tool definitions' },
  { value: 'system', label: 'System prompt' }, { value: 'own', label: 'Background calls' },
];
let filter = $state<Kind | 'all'>('all');
let copied = $state(false);

// Only the time matters here, so the picked bars are read from the summary of the same span.
const range = $derived.by((): [number, number] => costs.range(spanRead.value));
const spanRead = reader(() => (costs.bars ? `${store.backend}|${costs.span.from}|${costs.span.to}` : null), () => costs.summary(null));
const partsRead = reader<CostInternals>(
  () => (costs.bars && !spanRead.fresh ? null : `${store.backend}|${range[0]}|${range[1]}|${costs.revision}`),
  () => costs.internals(...range),
);
const parts = $derived(partsRead.value);

interface Line { id: string; name: string; kind: Kind; tokens: number | null; count: string; cost: number; change: CostInternal['change'] }
const lines = $derived.by((): Line[] => {
  if (!parts) return [];
  const of = (kind: 'instructions' | 'definitions' | 'system') => parts[kind].filter((item) => item.tokens > 0).map((item): Line => ({
    id: `${kind}:${item.id}`, name: kind === 'definitions' && !item.name.includes('servers') ? `${item.name} tools` : item.name, kind, tokens: item.tokens, count: `${item.sessions} session${item.sessions === 1 ? '' : 's'}`, cost: item.cost, change: item.change,
  }));
  const own = parts.own.filter((item) => item.calls > 0).map((item): Line => ({
    id: `own:${item.kind}`, name: item.name, kind: 'own', tokens: null, count: `${item.calls} call${item.calls === 1 ? '' : 's'}`, cost: item.cost, change: null,
  }));
  return [...of('instructions'), ...of('definitions'), ...of('system'), ...own]
    .filter((line) => filter === 'all' || line.kind === filter)
    .sort((a, b) => b.cost - a.cost || (b.tokens ?? 0) - (a.tokens ?? 0));
});
const day = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(JSON.stringify(parts, null, 2));
    copied = true;
    setTimeout(() => (copied = false), 1200);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}
</script>

<div class="internals">
  <CostPeriod summary={spanRead.value}>
    <Button icon={copied ? 'check' : 'copy'} disabled={!parts} onclick={copy}>{copied ? 'Copied' : 'Copy as JSON'}</Button>
    <Button icon="sparkles" title="Starts a new session with a prompt to make howlness cheaper; you can change it before you send it" onclick={() => costs.improve(range)}>Start a session</Button>
  </CostPeriod>
  {#if partsRead.error}
    <div class="internals-by" role="alert"><span class="ws-err small">{partsRead.error}</span><Button size="sm" action="refresh" onclick={() => partsRead.retry()}>Retry</Button></div>
  {/if}
  {#if !parts}
    {#if !partsRead.error}<Loading what="the internals" center />{/if}
  {:else}
    <div class="internals-by">
      <Segmented label="Show" value={filter} onchange={(next) => (filter = next)} options={FILTERS} />
      {#if parts.start}
        <span class="muted">A new session starts with about {fmtTokens(parts.start.definitions + parts.start.system + parts.start.instructions)} tokens before you write anything · version {parts.version}</span>
      {/if}
    </div>
    {#if !lines.length}
      <EmptyState line>{filter === 'own' ? 'howlness made no calls of its own in this time.' : 'Nothing measured yet. Start a session and send it a message.'}</EmptyState>
    {:else}
      <div role="table" aria-label="howlness internals">
        <div class="part head" role="row">
          <span role="columnheader">Part</span><span class="wide" role="columnheader">Kind</span>
          <span class="num" role="columnheader" data-tip="Estimated from the length of the text, in the newest session that has it">Tokens</span><span class="num wide" role="columnheader">Used in</span>
          <span class="num" role="columnheader" data-tip="Estimated: its size times what the sessions of this time paid to read a token">Cost</span><span class="num wide" role="columnheader">Last change</span>
        </div>
        {#each lines as line (line.id)}
          <div class="part" role="row">
            <span role="cell">{line.name}</span><span class="wide muted" role="cell">{KINDS[line.kind]}</span>
            <span class="num" role="cell">{line.tokens === null ? '' : line.tokens.toLocaleString('en-US')}</span><span class="num wide muted" role="cell">{line.count}</span>
            <span class="num" role="cell">{fmtUsdCents(line.cost)}</span>
            <span class="num wide" class:grew={!!line.change && line.change.by > 0} class:shrank={!!line.change && line.change.by < 0} role="cell"
              >{line.change ? `${line.change.by > 0 ? '+' : '−'}${Math.abs(line.change.by).toLocaleString('en-US')} on ${day(line.change.at)}` : ''}</span>
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .internals { container-type: inline-size; min-width: 0; min-height: 0; overflow-y: auto; padding: 14px 20px 24px; }
  .muted { color: var(--muted); }
  .internals-by { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin: 12px 0 8px; font-size: var(--type-hint); }
  .part { display: grid; grid-template-columns: minmax(140px, 1.6fr) minmax(110px, 1fr) 80px 100px 80px 140px; align-items: center; gap: 0 14px; min-height: 32px; padding: 0 6px; border-top: 1px solid var(--hairline); font-size: var(--type-control); }
  .part > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .part:not(.head):hover { background: var(--fill); }
  .head { min-height: 26px; border-top: 0; font-size: var(--type-hint); color: var(--faint); }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .grew { color: var(--warn); }
  .shrank { color: var(--ok); }
  @container (max-width: 700px) {
    .part { grid-template-columns: minmax(120px, 1fr) 72px 72px; }
    .wide { display: none; }
  }
</style>
