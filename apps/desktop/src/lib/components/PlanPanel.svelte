<script lang="ts">
import { chatStore } from '../store.svelte';
const store = chatStore();
import { Button } from '../ui';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import { planWindow } from '../planWindow';
import { planDisclosure } from '../planDisclosure.svelte';
import { planStatus } from '../planStatus';

/**
 * The visible plan of the session: the goal it is working towards and the steps.
 * The agent owns both through `set_goal`/`todo_write`; this is a read-out, so it
 * is a compact strip that expands, not an editor. The title row is its one fold
 * control; folded, it says which step is running.
 */
const plan = $derived(store.plan);
const goal = $derived(plan.goal);
const todos = $derived(plan.todos);
const hasPlan = $derived(!!goal || todos.length > 0);
const done = $derived(todos.filter((todo) => todo.status === 'completed').length);
const percent = $derived(todos.length ? Math.round((done / todos.length) * 100) : 0);
const status = $derived(planStatus(goal?.status, todos));
const running = $derived(todos.find((todo) => todo.status === 'in_progress'));
// "No steps yet" is a promise that some are coming; once the session stopped working nobody is going to write them.
const working = $derived(store.session(store.sessionId)?.state === 'running');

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

let list = $state<HTMLOListElement>();
// The whole list can be taller than its cap: each time it appears (asked for, or unfolded) it starts at the running
// step, not at the first one. It does not follow later progress, so it never scrolls under the reader.
$effect(() => {
  if (!showAll || !list) return;
  const row = list.querySelector('.in_progress');
  if (row) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
});
</script>

{#if hasPlan}
  <div class="hl-plan" class:open>
    <button type="button" class="hl-plan-bar" aria-expanded={open}
      title={goal ? `${goal.objective}${goal.doneWhen ? ` — DoD: ${goal.doneWhen}` : ''}` : 'The steps the agent planned'}
      onclick={() => (planDisclosure.open = !planDisclosure.open)}>
      <span class="hl-plan-icon" aria-hidden="true"><Icon name="target" size={13} /></span>
      <span class="hl-plan-objective">{goal?.objective ?? 'Plan'}</span>
      {#if !open && running}
        <span class="hl-plan-now"><span class="hl-plan-todo-mark" aria-hidden="true"><Spinner size={10} /></span><span>{running.content}</span></span>
      {/if}
      <span class="hl-plan-end">
      {#if goal}<span class="hl-plan-status {status}">{status}</span>{/if}
      {#if todos.length > 0}
        <span class="hl-plan-progress" title={`${done} of ${todos.length} steps done`}>
          <span class="hl-plan-meter" aria-hidden="true"><i style={`width:${percent}%`}></i></span>
          {done}/{todos.length} steps
        </span>
      {/if}
      <span class="hl-plan-toggle" aria-hidden="true"><Icon name={open ? 'chevron-down' : 'chevron-right'} size={13} /></span>
      </span>
    </button>

    {#if open && (goal?.doneWhen || goal?.note || todos.length > 0 || working)}
      <div class="hl-plan-body">
        {#if goal?.doneWhen}<p class="hl-plan-when"><span>DoD</span>{goal.doneWhen}</p>{/if}
        {#if goal?.note}<p class="hl-plan-note">{goal.note}</p>{/if}
        {#if todos.length > 0}
          <ol class="hl-plan-todos" class:all={showAll} bind:this={list}>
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
            <Button size="sm" quiet class="hl-plan-more" aria-expanded={showAll} onclick={() => (showAll = !showAll)}>
              {showAll ? 'Show fewer steps' : `Show all ${todos.length} steps`}
            </Button>
          {/if}
        {:else if working}
          <p class="ws-faint small">No steps written down yet.</p>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  /* One flat panel: its tone sets it apart, not an outline. */
  .hl-plan { min-width: 0; background: var(--surface-field); container-type: inline-size; }
  .hl-plan-bar {
    display: flex; align-items: center; gap: 8px; width: 100%;
    background: none; border: 0; padding: 4px 8px; cursor: pointer; text-align: left;
    font: var(--type-hint) var(--sans); color: var(--muted);
  }
  .hl-plan-bar:hover { background: color-mix(in srgb, var(--text-bright) 4%, transparent); }
  .hl-plan-icon { display: inline-flex; color: var(--primary); }
  .hl-plan-objective { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
  .hl-plan-now { display: flex; flex: 0 1 auto; align-items: center; gap: 6px; min-width: 0; margin-left: 8px; font-family: var(--sans); color: var(--text); }
  .hl-plan-now > span:last-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-plan-now .hl-plan-todo-mark { color: var(--primary); }
  .hl-plan-end { display: inline-flex; flex: none; align-items: center; gap: 8px; margin-left: auto; }
  .hl-plan-status {
    flex: none; font-size: var(--type-micro); text-transform: capitalize;
    background: color-mix(in srgb, currentColor 15%, transparent); padding: 0 6px; line-height: 17px;
  }
  .hl-plan-status.active { color: var(--primary); }
  .hl-plan-status.done { color: var(--ok); }
  .hl-plan-status.blocked { color: var(--error); }
  .hl-plan-progress { display: inline-flex; align-items: center; gap: 6px; flex: none; color: var(--muted); }
  .hl-plan-meter { display: inline-block; width: 54px; height: 4px; background: color-mix(in srgb, var(--neutral) 18%, transparent); }
  .hl-plan-meter i { display: block; height: 100%; background: var(--primary); }
  .hl-plan-toggle { display: inline-flex; color: var(--faint); }
  .hl-plan-body { padding: 2px 9px 8px 29px; display: grid; gap: 5px; }
  .hl-plan-when { margin: 0; font: var(--type-hint) var(--sans); color: var(--muted); }
  .hl-plan-when span { font: var(--type-micro) var(--sans); color: var(--faint); margin-right: 6px; }
  .hl-plan-note { margin: 0; font: var(--type-hint) var(--sans); color: var(--warn); }
  .hl-plan-todos { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
  /* At most half the window, and less in a short one, so the button and the composer stay on screen. */
  .hl-plan-todos.all { max-height: clamp(96px, calc(100vh - 420px), 50vh); overflow-y: auto; }
  /* In a narrow pane the words matter more than the meter: the count beside it says the same. */
  @container (max-width: 560px) { .hl-plan-meter { display: none; } }
  :global(.hl-plan .hl-plan-more) { justify-self: start; background: var(--surface-lift); color: var(--text); }
  :global(.hl-plan .hl-plan-more:hover) { background: var(--surface-hover); }
  .hl-plan-todo { display: flex; align-items: flex-start; gap: 7px; font: var(--type-hint)/1.4 var(--sans); color: var(--muted); }
  .hl-plan-todo-mark { display: inline-flex; padding-top: 1px; flex: none; color: var(--faint); }
  .hl-plan-todo.in_progress { color: var(--text-bright); font-weight: 500; }
  .hl-plan-todo.in_progress .hl-plan-todo-mark { color: var(--primary); }
  .hl-plan-todo.completed .hl-plan-todo-text { text-decoration: line-through; opacity: .65; }
  .hl-plan-todo.completed .hl-plan-todo-mark { color: var(--ok); }
</style>
