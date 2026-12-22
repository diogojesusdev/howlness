<script lang="ts">
/** The top bar's list of everything waiting on the user, in every workspace. Quiet when there is nothing. */
import Button from '../ui/Button.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Popover from '../ui/Popover.svelte';
import { needsYou, type Need } from '../needsYou';
import { isUnread } from '../sessionsSeen';
import { fmtTime } from '../format';
import { store } from '../store.svelte';
import StateMark from './StateMark.svelte';

let open = $state(false);
const needs = $derived(needsYou(store.app?.sessions ?? [], (session) => isUnread(session, store.seenSessions(session.scopeId))));
const waiting = $derived(needs.filter((need) => need.kind === 'approval' || need.kind === 'question').length);
/** What the user already has in front of them is not worth a jump. */
const markOf = (need: Need) => (need.kind === 'failed' ? 'failed' : need.kind === 'review' ? 'done' : 'needs');

function go(need: Need): void {
  open = false;
  if (need.session.reviewId) { store.openReview(need.session.reviewId); return; }
  store.tab = 'workspace';
  void store.openSession(need.session.scopeId, need.session.id);
}
</script>

<Popover bind:open align="end" label="Needs you" class="need-pop">
  {#snippet trigger({ open: shown, toggle })}
    <Button quiet icon="bell" class={waiting ? 'need-on' : ''} aria-expanded={shown} aria-haspopup="dialog" onclick={toggle}
      title={needs.length ? 'Questions, permissions, failures and finished reviews, in every workspace' : 'Nothing needs you'}>
      <span class="hl-top-word">Needs you</span>{#if needs.length}<span class="ws-tab-badge" class:warn={waiting > 0}>{needs.length}</span>{/if}
    </Button>
  {/snippet}
  {#each needs as need (need.session.id)}
    <button type="button" class="need-row" onclick={() => go(need)}>
      <span class="need-mark"><StateMark state={markOf(need)} approval={need.kind === 'approval'} unread={need.kind === 'review'} title={need.text} /></span>
      <span class="need-text"><span class="need-title">{need.session.title}</span><small>{need.text} · {store.scope(need.session.scopeId)?.label ?? 'No workspace'} · {fmtTime(need.session.updatedAt)}</small></span>
    </button>
  {:else}
    <EmptyState icon="circle-check" title="Nothing needs you">Questions, tool permissions, failures and finished reviews show here, from every workspace.</EmptyState>
  {/each}
</Popover>

<style>
  :global(.need-pop) { width: 360px; padding: 4px; }
  .need-row { display: flex; align-items: flex-start; gap: 9px; width: 100%; padding: 6px 8px; border: 0; background: transparent; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
  .need-row:hover, .need-row:focus-visible { background: color-mix(in srgb, var(--text-bright) 8%, transparent); outline: none; }
  .need-mark { flex: none; display: inline-flex; justify-content: center; width: 14px; padding-top: 3px; }
  .need-text { display: grid; min-width: 0; gap: 1px; }
  .need-title { overflow: hidden; font-size: var(--type-control); text-overflow: ellipsis; white-space: nowrap; }
  .need-text small { overflow: hidden; color: var(--muted); font-size: var(--type-hint); text-overflow: ellipsis; white-space: nowrap; }
</style>
