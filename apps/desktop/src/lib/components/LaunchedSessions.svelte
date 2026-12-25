<script lang="ts">
import type { SessionSummary } from '@howlness/protocol';
import { fmtTime } from '../format';
import { awaitsApproval, launchedLine, launchedState, leadRole, leadTitle, stateMark } from '../orchestration';
import { chatStore } from '../store.svelte';
const store = chatStore();
import ContactMark from './ContactMark.svelte';
import HeaderGroup from './HeaderGroup.svelte';
import Icon from './Icon.svelte';
import StateMark from './StateMark.svelte';

/**
 * Under a Workspace Master's chat header: the compact list of every session it
 * started or messaged (the legacy tool's `LaunchedSessions`): state, name, the last result
 * once finished; a click opens one, and its chevron unfolds the session's live
 * todo list. A finished one stays in the list rather than dropping out when its
 * turn ends. It is one of the header's two groups (see `HeaderGroup`); a
 * session's own sub-agents sit in the group beside it.
 */
let { workspaceMaster, part = 'all', open = $bindable(false) }: {
  workspaceMaster: SessionSummary;
  /** `toggle` sits on the header's role line, `list` in the strip under it; the header owns `open` for both. */
  part?: 'all' | 'toggle' | 'list';
  open?: boolean;
} = $props();

/** The sessions whose todo list is unfolded. */
let unfolded = $state<Record<string, boolean>>({});

function toggleTodos(session: SessionSummary): void {
  unfolded[session.id] = !unfolded[session.id];
  if (unfolded[session.id]) void store.watchPlan(session.id);
}

const shown = $derived(store.sessionIndex.launched(workspaceMaster));

const openOne = (session: SessionSummary) => void store.openSessionFromCard(session.scopeId, session.id);

/** Open while this lead stays on screen; another lead's header starts folded. */
let shownId: string | undefined;
$effect(() => {
  const id = workspaceMaster.id;
  if (shownId === undefined || shownId === id) { shownId = id; return; }
  shownId = id;
  if (part !== 'list') open = false;
});
</script>

<HeaderGroup
  icon="orbit"
  label={`Launched by this ${leadTitle(leadRole(workspaceMaster))}`}
  ariaLabel={`Sessions launched by this ${leadTitle(leadRole(workspaceMaster))}`}
  count={shown.length}
  {part}
  {open}
  ontoggle={() => (open = !open)}
  groupClass="hl-launched">
  {#each shown as session (session.id)}
    {@const line = launchedLine(session)}
    <li>
      <div class="hl-launched-line">
        <button type="button" class="hl-launched-fold" aria-expanded={!!unfolded[session.id]} aria-label={`${unfolded[session.id] ? 'Hide' : 'Show'} the todo list of ${session.title}`}
          title={session.todosTotal ? `Todo list: ${session.todosDone ?? 0}/${session.todosTotal} done` : 'Todo list'} onclick={() => toggleTodos(session)}>
          <Icon name={unfolded[session.id] ? 'chevron-down' : 'chevron-right'} size={11} />
        </button>
        <button type="button" class="hl-sess-row hl-launched-row" class:needs={launchedState(session) === 'needs'}
          title={`${session.title}\n${line.text}`} onclick={() => openOne(session)}>
          <StateMark state={stateMark(session)} seed={session.id} approval={awaitsApproval(session)} />
          {#if session.emoji}<span class="hl-sess-emoji" aria-hidden="true">{session.emoji}</span>{/if}
          <span class="hl-sess-title"><span class="hl-sess-text">{session.title || 'Untitled session'}</span>{#if session.contact}<ContactMark {session} />{/if}</span>
          <span class={`hl-sess-sub ${line.tone}`}>{line.text}</span>
          <span class="hl-sess-time">{fmtTime(session.lastTurnEndedAt ?? session.updatedAt)}</span>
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
                <span class="hl-launched-todo-mark" aria-hidden="true"><Icon name={todo.status === 'completed' ? 'circle-check' : todo.status === 'in_progress' ? 'circle-dot' : 'circle-dashed'} size={12} /></span>
                <span class="hl-launched-todo-text">{todo.content}</span>
              </li>
            {/each}
          {/if}
        </ul>
      {/if}
    </li>
  {/each}
</HeaderGroup>

<style>
  .hl-launched-line { display: flex; align-items: center; gap: 2px; }
  .hl-launched-fold { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 20px; border: 0; padding: 0; background: none; color: var(--muted); cursor: pointer; }
  .hl-launched-fold:hover { color: var(--text); }
  .hl-launched-line > .hl-launched-row { flex: 1 1 auto; min-width: 0; }
  .hl-launched-todos { list-style: none; margin: 1px 0 3px 22px; padding: 0 0 0 8px; border-left: 1px solid var(--border); display: grid; gap: 1px; }
  .hl-launched-todo { display: flex; gap: 6px; font-size: var(--type-hint); line-height: 16px; color: var(--muted); }
  .hl-launched-todo.in_progress { color: var(--accent); }
  .hl-launched-todo.completed { color: var(--faint); }
  .hl-launched-todo.completed .hl-launched-todo-text { text-decoration: line-through; }
  .hl-launched-todo.faint { color: var(--faint); }
  .hl-launched-todo-mark { flex: none; width: 10px; text-align: center; }
  .hl-launched-todo-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
