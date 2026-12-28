<script lang="ts">
import { chatStore } from '../store.svelte';
const store = chatStore();
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import { planDisclosure } from '../planDisclosure.svelte';
import { planStatus } from '../planStatus';

/** The session's plan in the header: the running step and how far it got. It opens the plan strip (PlanPanel). */
const goal = $derived(store.plan.goal);
const todos = $derived(store.plan.todos);
const done = $derived(todos.filter((todo) => todo.status === 'completed').length);
const status = $derived(planStatus(goal?.status, todos));
const running = $derived(todos.find((todo) => todo.status === 'in_progress'));
const working = $derived(store.session(store.sessionId)?.state === 'running');
const count = $derived(todos.length ? `${done}/${todos.length}` : 'Goal');
const label = $derived(`${planDisclosure.open ? 'Hide' : 'Show'} the plan: ${goal?.objective ?? 'steps'}${todos.length ? `, ${done} of ${todos.length} steps done` : ''}`);
</script>

{#if goal || todos.length > 0}
  <button type="button" class="hl-plan-chip" class:blocked={status === 'blocked'} aria-expanded={planDisclosure.open} aria-label={label}
    data-tip={goal?.objective ?? 'The steps the agent planned'} onclick={() => (planDisclosure.open = !planDisclosure.open)}>
    {#if running && working}
      <Spinner size={10} /><span class="hl-plan-chip-step">{running.content}</span>
    {:else}
      <Icon name={status === 'done' ? 'circle-check' : 'target'} size={12} />
    {/if}
    <span>{planDisclosure.open ? 'Plan' : status === 'blocked' ? `Blocked · ${count}` : count}</span>
    <Icon name={planDisclosure.open ? 'chevron-down' : 'chevron-right'} size={12} />
  </button>
{/if}

<style>
  .hl-plan-chip { flex: 0 1 auto; min-width: 0; display: inline-flex; align-items: center; gap: 5px; height: var(--control-h-sm, 24px); padding: 0 6px; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--muted); font: var(--type-hint) var(--sans); white-space: nowrap; cursor: pointer; }
  .hl-plan-chip:hover, .hl-plan-chip[aria-expanded='true'] { background: var(--fill); color: var(--text); }
  .hl-plan-chip.blocked { color: var(--warn); }
  .hl-plan-chip > :global(*) { flex: none; }
  .hl-plan-chip > .hl-plan-chip-step { flex: 0 1 auto; min-width: 0; max-width: 32ch; overflow: hidden; text-overflow: ellipsis; color: var(--text); }
  @container chat-head (max-width: 900px) { .hl-plan-chip-step { display: none; } }
</style>
