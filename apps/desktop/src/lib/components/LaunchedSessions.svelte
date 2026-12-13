<script lang="ts">
import type { SessionSummary } from '@howlness/protocol';
import { fmtTime } from '../format';
import { launchedLine, launchedSessions, launchedState, leadRole, stateMark } from '../orchestration';
import { store } from '../store.svelte';
import ContactMark from './ContactMark.svelte';
import Icon from './Icon.svelte';
import StateMark from './StateMark.svelte';

/**
 * Under an orchestrator's chat header: the compact list of every session it
 * started or messaged (MAI's `LaunchedSessions`): state, name, the last result
 * once finished; a click opens one, and its chevron unfolds the session's live
 * todo list. A finished one stays in the list rather than dropping out when its
 * turn ends.
 */
let { orchestrator }: { orchestrator: SessionSummary } = $props();

let open = $state(false);
/** The sessions whose todo list is unfolded. */
let unfolded = $state<Record<string, boolean>>({});

function toggleTodos(session: SessionSummary): void {
  unfolded[session.id] = !unfolded[session.id];
  if (unfolded[session.id]) void store.watchPlan(session.id);
}

const sessions = $derived(store.app?.sessions ?? []);
const shown = $derived(launchedSessions(orchestrator, sessions));

const openOne = (session: SessionSummary) => void store.openSession(session.scopeId, session.id);
</script>

{#if shown.length > 0}
  <div class="hl-launched" role="group" aria-label={`Sessions launched by this ${leadRole(orchestrator) ?? 'orchestrator'}`}>
    <div class="hl-launched-head">
      <button type="button" class="hl-launched-toggle" aria-expanded={open} onclick={() => (open = !open)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} />
        <Icon name="orbit" size={11} />
        <span>Launched by this {leadRole(orchestrator) ?? 'orchestrator'}</span>
        <span class="hz-sess-count">{shown.length}</span>
      </button>
    </div>
    {#if open}
      <ul class="hl-launched-list">
        {#each shown as session (session.id)}
          {@const line = launchedLine(session)}
          <li>
            <div class="hl-launched-line">
            <button type="button" class="hl-launched-fold" aria-expanded={!!unfolded[session.id]} aria-label={`${unfolded[session.id] ? 'Hide' : 'Show'} the todo list of ${session.title}`}
              title={session.todosTotal ? `Todo list: ${session.todosDone ?? 0}/${session.todosTotal} done` : 'Todo list'} onclick={() => toggleTodos(session)}>
              <Icon name={unfolded[session.id] ? 'chevron-down' : 'chevron-right'} size={11} />
            </button>
            <button type="button" class="hl-launched-row" class:needs={launchedState(session) === 'needs'}
              title={`${session.title}\n${line.text}`} onclick={() => openOne(session)}>
              <StateMark state={stateMark(session)} seed={session.id} />
              {#if session.emoji}<span class="hl-launched-emoji" aria-hidden="true">{session.emoji}</span>{/if}
              <span class="hl-launched-title"><span class="hl-launched-text">{session.title || 'Untitled session'}</span>{#if session.contact}<ContactMark {session} />{/if}</span>
              <span class={`hl-launched-sub ${line.tone}`}>{line.text}</span>
              <span class="hl-launched-time">{fmtTime(session.lastTurnEndedAt ?? session.updatedAt)}</span>
            </button>
            </div>
            {#if unfolded[session.id]}
              {@const plan = store.watchedPlans[session.id]}
              <ul class="hl-launched-todos" aria-label={`Todo list of ${session.title}`}>
                {#if !plan}
                  <li class="hl-launched-todo faint">Loading…</li>
                {:else if plan.todos.length === 0}
                  <li class="hl-launched-todo faint">{plan.goal ? `No todo list yet · goal: ${plan.goal.objective}` : 'No goal or todo list yet.'}</li>
                {:else}
                  {#each plan.todos as todo (todo.id)}
                    <li class={`hl-launched-todo ${todo.status}`}>
                      <span class="hl-launched-todo-mark" aria-hidden="true">{todo.status === 'completed' ? '✓' : todo.status === 'in_progress' ? '▸' : '○'}</span>
                      <span class="hl-launched-todo-text">{todo.content}</span>
                    </li>
                  {/each}
                {/if}
              </ul>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/if}

<style>
  .hl-launched { display: grid; gap: 3px; margin-top: 2px; }
  .hl-launched-head { display: flex; align-items: center; gap: 6px; }
  .hl-launched-toggle { display: inline-flex; align-items: center; gap: 5px; border: 0; padding: 1px 0; background: none; color: var(--muted); font: 10.5px var(--mono); text-transform: uppercase; letter-spacing: .05em; cursor: pointer; }
  .hl-launched-list { list-style: none; margin: 0; padding: 0 0 0 14px; display: grid; gap: 1px; max-height: 320px; overflow-y: auto; }
  .hl-launched-line { display: flex; align-items: center; gap: 2px; }
  .hl-launched-fold { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 20px; border: 0; padding: 0; background: none; color: var(--muted); cursor: pointer; }
  .hl-launched-fold:hover { color: var(--text); }
  .hl-launched-line > .hl-launched-row { flex: 1 1 auto; min-width: 0; }
  .hl-launched-todos { list-style: none; margin: 1px 0 3px 22px; padding: 0 0 0 8px; border-left: 1px solid var(--border); display: grid; gap: 1px; }
  .hl-launched-todo { display: flex; gap: 6px; font-size: 11.5px; line-height: 16px; color: var(--muted); }
  .hl-launched-todo.in_progress { color: var(--accent); }
  .hl-launched-todo.completed { color: var(--faint); }
  .hl-launched-todo.completed .hl-launched-todo-text { text-decoration: line-through; }
  .hl-launched-todo.faint { color: var(--faint); }
  .hl-launched-todo-mark { flex: none; width: 10px; text-align: center; }
  .hl-launched-todo-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-launched-row { display: grid; grid-template-columns: auto auto minmax(60px, max-content) minmax(0, 1fr) auto; align-items: center; gap: 6px; width: 100%; padding: 2px 6px; border: 1px solid transparent; background: none; color: inherit; font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
  .hl-launched-row:hover { border-color: var(--border-strong); background: rgba(240, 228, 212, 0.03); }
  .hl-launched-row.needs { border-color: rgba(217, 164, 65, 0.4); }
  .hl-launched-emoji { font-size: 12px; }
  .hl-launched-title { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 220px; }
  .hl-launched-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-launched-sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .hl-launched-sub.amber { color: var(--warn); }
  .hl-launched-sub.green { color: #a4c04a; }
  .hl-launched-sub.red { color: var(--error); }
  .hl-launched-time { color: var(--faint); font-size: 11px; }
</style>
