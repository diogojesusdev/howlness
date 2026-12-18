<script lang="ts">
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import { planWindow } from '../planWindow';
import { planDisclosure } from '../planDisclosure.svelte';
import { planStatus } from '../planStatus';

/**
 * The visible plan of the session: the goal it is working towards and the steps.
 * The agent owns both through `set_goal`/`todo_write`; this is a read-out, so it
 * is a compact strip that expands, not an editor.
 */
const plan = $derived(store.plan);
const goal = $derived(plan.goal);
const todos = $derived(plan.todos);
const hasPlan = $derived(!!goal || todos.length > 0);
const done = $derived(todos.filter((todo) => todo.status === 'completed').length);
const percent = $derived(todos.length ? Math.round((done / todos.length) * 100) : 0);
const status = $derived(planStatus(goal?.status, todos));

/** The disclosure is one preference for every session (`planDisclosure`); only its "show all" window is this panel's. */
const open = $derived(planDisclosure.open);
let showAll = $state(false);
let sessionFor = $state<string | null>(null);
const windowed = $derived(planWindow(todos));
const shown = $derived(showAll ? { items: todos, before: 0, after: 0 } : windowed);

// The window inside the body belongs to the session it was opened on, not to the reader: a plan of another session
// starts with its own steps. The disclosure itself is not reset here; it follows the reader across sessions.
$effect(() => {
  const id = store.sessionId;
  if (id === sessionFor) return;
  sessionFor = id;
  showAll = false;
});
</script>

{#if hasPlan}
  <div class="hl-plan" class:open>
    <button type="button" class="hl-plan-bar" aria-expanded={open}
      title={goal ? `${goal.objective}${goal.doneWhen ? ` — DoD: ${goal.doneWhen}` : ''}` : 'The steps the agent planned'}
      onclick={() => (planDisclosure.open = !planDisclosure.open)}>
      <span class="hl-plan-icon" aria-hidden="true"><Icon name="target" size={13} /></span>
      <span class="hl-plan-objective">{goal?.objective ?? 'Plan'}</span>
      {#if goal}<span class="hl-plan-status {status}">{status}</span>{/if}
      {#if todos.length > 0}
        <span class="hl-plan-progress" title={`${done} of ${todos.length} steps done`}>
          <span class="hl-plan-meter" aria-hidden="true"><i style={`width:${percent}%`}></i></span>
          {done}/{todos.length}
        </span>
      {/if}
      <span class="hl-plan-toggle" aria-hidden="true"><Icon name={open ? 'chevron-up' : 'chevron-down'} size={13} /></span>
    </button>

    {#if open}
      <div class="hl-plan-body">
        {#if goal?.doneWhen}<p class="hl-plan-when"><span>DoD</span>{goal.doneWhen}</p>{/if}
        {#if goal?.note}<p class="hl-plan-note">{goal.note}</p>{/if}
        {#if todos.length > 0}
          <ol class="hl-plan-todos">
            {#each shown.items as todo (todo.id)}
              <li class={`hl-plan-todo ${todo.status}`}>
                <span class="hl-plan-todo-mark" aria-hidden="true">
                  {#if todo.status === 'completed'}<Icon name="circle-check" size={12} />
                  {:else if todo.status === 'in_progress'}<Spinner size={10} />
                  {:else}<Icon name="circle-dot" size={12} />{/if}
                </span>
                <span class="hl-plan-todo-text">{todo.content}</span>
              </li>
            {/each}
          </ol>
          {#if windowed.before + windowed.after > 0}
            <button type="button" class="hl-plan-more" onclick={() => (showAll = !showAll)}>
              <Icon name={showAll ? 'chevron-up' : 'chevron-down'} size={12} />
              {#if showAll}Show fewer steps
              {:else}Show all {todos.length} steps{windowed.before ? ` · ${windowed.before} earlier` : ''}{windowed.after ? ` · ${windowed.after} later` : ''}{/if}
            </button>
          {/if}
        {:else}
          <p class="ws-faint small">No steps written down yet.</p>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .hl-plan { min-width: 0; border: 1px solid var(--border-strong); border-left: 2px solid var(--primary); background: var(--surface-input); }
  .hl-plan.open { background: #201c18; }
  .hl-plan-bar {
    display: flex; align-items: center; gap: 8px; width: 100%;
    background: none; border: 0; padding: 4px 8px; cursor: pointer; text-align: left;
    font: 11.5px var(--mono); color: var(--muted);
  }
  .hl-plan-bar:hover { background: color-mix(in srgb, var(--text-bright) 4%, transparent); }
  .hl-plan-icon { display: inline-flex; color: var(--primary); }
  .hl-plan-objective { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
  .hl-plan-status {
    flex: none; font-size: 10px; text-transform: uppercase; letter-spacing: .06em;
    border: 1px solid currentColor; padding: 0 5px; line-height: 15px;
  }
  .hl-plan-status.active { color: var(--primary); }
  .hl-plan-status.done { color: var(--ok); }
  .hl-plan-status.blocked { color: var(--error); }
  .hl-plan-progress { display: inline-flex; align-items: center; gap: 6px; flex: none; color: var(--muted); }
  .hl-plan-meter { display: inline-block; width: 54px; height: 4px; background: color-mix(in srgb, var(--neutral) 18%, transparent); }
  .hl-plan-meter i { display: block; height: 100%; background: var(--primary); }
  .hl-plan-toggle { display: inline-flex; color: var(--faint); }
  .hl-plan-body { border-top: 1px solid var(--border); padding: 6px 9px 8px; display: grid; gap: 5px; }
  .hl-plan-when { margin: 0; font: 11.5px var(--sans); color: var(--muted); }
  .hl-plan-when span { font: 10px var(--mono); text-transform: uppercase; letter-spacing: .06em; color: var(--faint); margin-right: 6px; }
  .hl-plan-note { margin: 0; font: 11.5px var(--sans); color: var(--warn); }
  .hl-plan-todos { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
  .hl-plan-more {
    justify-self: start; display: inline-flex; align-items: center; gap: 5px;
    background: none; border: 1px solid var(--border); padding: 1px 8px; cursor: pointer;
    font: 10.5px var(--mono); color: var(--muted);
  }
  .hl-plan-more:hover { color: var(--text); border-color: var(--border-strong); }
  .hl-plan-todo { display: flex; align-items: flex-start; gap: 7px; font: 12px/1.4 var(--sans); color: var(--muted); }
  .hl-plan-todo-mark { display: inline-flex; padding-top: 1px; flex: none; color: var(--faint); }
  .hl-plan-todo.in_progress { color: var(--text); }
  .hl-plan-todo.in_progress .hl-plan-todo-mark { color: var(--primary); }
  .hl-plan-todo.completed .hl-plan-todo-text { text-decoration: line-through; opacity: .65; }
  .hl-plan-todo.completed .hl-plan-todo-mark { color: var(--ok); }
</style>
