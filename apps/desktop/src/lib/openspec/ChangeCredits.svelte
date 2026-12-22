<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import type { ChangeDetail, OpenSpecStep } from '@howlness/protocol';
import { store } from '../store.svelte';
import { fmtCredits, fmtUsd } from '../format';
import { STEPS } from './steps';

/**
 * The Credits tab of the change side bar: what the change's Copilot sessions
 * spent, in total, per step (Propose, Apply, Archive) and per session. It used
 * to sit inside the stage list.
 */
let { scopeId, detail }: { scopeId: string; detail: ChangeDetail } = $props();

const cost = $derived(detail.cost);
const sessions = $derived(cost?.sessions ?? []);
const stepRows = $derived(STEPS.map((step: OpenSpecStep) => ({ step, cost: cost?.steps.find((item) => item.step === step) ?? null })));
const amount = (credits: number | null | undefined, usd: number | null | undefined) => ((credits ?? 0) > 0 ? fmtCredits(credits) : (usd ?? 0) > 0 ? fmtUsd(usd ?? 0) : '–');
const any = $derived((cost?.credits ?? 0) > 0 || (cost?.total ?? 0) > 0);
</script>

<section class="cc" aria-label="Credits">
  {#if !any}
    <EmptyState line>Nothing spent yet: the sessions of this change have not used any credits.</EmptyState>
  {:else}
    <div class="cc-total">
      {#if (cost?.credits ?? 0) > 0}<span title="AI credits spent by every session of this change"><strong>Copilot</strong> {fmtCredits(cost?.credits)}</span>{/if}
      {#if (cost?.total ?? 0) > 0}<span title="What every session of this change cost"><strong>Total</strong> {fmtUsd(cost?.total ?? 0)}</span>{/if}
    </div>
    <div class="cc-title">Per step</div>
    <ul class="cc-list">
      {#each stepRows as row (row.step)}
        <li><span class="cc-name">{row.step}</span><span class="ws-credits">{amount(row.cost?.credits, row.cost?.usd)}</span></li>
      {/each}
    </ul>
    {#if sessions.length > 0}
      <div class="cc-title">Per session ({sessions.length})</div>
      <ul class="cc-list">
        {#each sessions as row (row.id ?? `removed-${row.title}`)}
          <li>
            {#if row.id}
              <button type="button" class="cc-name cc-link" title="Open this session" onclick={() => void store.openSession(scopeId, row.id!)}>{row.title || 'Session'}</button>
            {:else}
              <span class="cc-name" title="Sessions that were deleted still count towards the total">{row.title}</span>
            {/if}
            {#if row.stage}<span class="ws-faint cc-stage">{row.stage}</span>{/if}
            <span class="ws-credits">{amount(row.credits, row.usd)}</span>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</section>

<style>
  .cc { display: grid; gap: 6px; min-width: 0; font-size: var(--type-hint); }
  .cc-total { display: flex; flex-wrap: wrap; gap: 4px 14px; font: var(--type-code) var(--mono); color: var(--text); }
  .cc-total strong { color: var(--faint); font-weight: 600; margin-right: 4px; }
  .cc-title { margin-top: 4px; font-size: var(--type-micro); font-weight: 700; color: var(--faint); }
  .cc-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
  .cc-list li { display: flex; align-items: baseline; gap: 8px; min-width: 0; padding: 2px 0; border-bottom: 1px solid var(--border); }
  .cc-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
  .cc-link { background: transparent; border: 0; padding: 0; font: inherit; color: var(--text); cursor: pointer; }
  .cc-link:hover { text-decoration: underline; }
  .cc-stage { font-size: var(--type-hint); white-space: nowrap; }
</style>
