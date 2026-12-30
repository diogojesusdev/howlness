<script lang="ts">
/**
 * The failing checks of one pull request, each a row that opens that check's own page on GitHub (the job or check run,
 * not the PR's checks tab). Read when it is first shown; used by the "N failing" popover and the PR hover card.
 */
import { checkLink, checkStateLabel, failingChecks } from '../prChecks';
import { refs } from '../refs.svelte';
import { openExternal } from '../shell';
import Loading from '../ui/Loading.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import Icon from './Icon.svelte';

let { scopeId, target, label }: { scopeId: string; target: { kind: 'pr'; host: string | null; repo: string; number: number }; label: string } = $props();

$effect(() => { void refs.loadPrChecks(scopeId, target); });

const lookup = $derived(refs.prChecks(target));
const failing = $derived(lookup?.status === 'ok' ? failingChecks(lookup.data) : []);
</script>

<div class="hl-fail-list" role="menu" aria-label={label}>
  {#if !lookup || lookup.status === 'loading'}
    <Loading what="the checks" />
  {:else if lookup.status === 'error'}
    <p class="hl-fail-note">Could not read the checks from GitHub: {lookup.message}</p>
  {:else if failing.length === 0}
    <p class="hl-fail-note">No check fails now: it may have been re-run since.</p>
  {:else}
    {#each failing as check, index (index)}
      {@const link = checkLink(check)}
      <MenuItem class="hl-fail-row" disabled={!link} title={link ? `Open the ${check.name} check on GitHub` : 'GitHub gave no page for this check'} onclick={() => { if (link) void openExternal(link); }}>
        <Icon name="circle-x" size={12} /><span class="hl-fail-name">{check.name}</span>
        {#if check.state.toUpperCase() !== 'FAILURE'}<span class="hl-fail-state">{checkStateLabel(check.state)}</span>{/if}
        {#if link}<Icon name="external-link" size={12} />{/if}
      </MenuItem>
    {/each}
  {/if}
</div>

<style>
  .hl-fail-list { display: flex; flex-direction: column; min-width: 0; }
  .hl-fail-list :global(.hl-fail-row) { gap: 6px; }
  .hl-fail-list :global(.hl-fail-row > .hl-ico:first-child) { color: var(--error); flex: none; }
  .hl-fail-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
  .hl-fail-state { flex: none; color: var(--faint); }
  .hl-fail-note { margin: 0; padding: 4px 9px; color: var(--muted); font-size: var(--type-hint); }
</style>
