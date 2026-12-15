<script lang="ts">
import type { SessionSummary } from '@howlness/protocol';
import { fmtTime } from '../format';
import { awaitsApproval, launchedState, stateMark, subagentsOf, waitingText, workerTitle } from '../orchestration';
import { store } from '../store.svelte';
import HeaderGroup from './HeaderGroup.svelte';
import StateMark from './StateMark.svelte';

/**
 * The sub-agents a session spawned with `task`, in its chat header: the other group of the header strip, beside what a
 * lead launched, and for every kind of session — an ordinary session that spawned workers says so here, one that spawned
 * none shows nothing. A row is the rail's compact row (state, name, what it is doing, when), not the thread's card; a
 * click opens the sub-agent.
 */
let { session }: { session: SessionSummary } = $props();

let open = $state(false);

/**
 * What a sub-agent is doing, in a word: its finished reply is in its own session, not in a header row (the launched
 * rows beside it show the last result because that is what a lead delegates for).
 */
function stateLine(child: SessionSummary): { text: string; tone: string } {
  switch (launchedState(child)) {
    case 'needs': return { text: waitingText(child), tone: 'amber' };
    case 'running': return { text: 'Working…', tone: 'green' };
    case 'error': return { text: child.state === 'interrupted' ? 'Stopped' : 'Failed', tone: 'red' };
    default: return { text: 'Done', tone: '' };
  }
}

const children = $derived(subagentsOf(session.id, store.app?.sessions ?? []));

/** Open while this session stays on screen; another session's header starts folded. */
let shownId: string | undefined;
$effect(() => {
  const id = session.id;
  if (shownId === undefined || shownId === id) { shownId = id; return; }
  shownId = id;
  open = false;
});
const openOne = (child: SessionSummary) => void store.openSession(child.scopeId, child.id);
</script>

<HeaderGroup
  icon="git-fork"
  label="Sub-agents from this session"
  ariaLabel="Sub-agents from this session"
  title="The sub-agents this session spawned with the task tool"
  count={children.length}
  {open}
  ontoggle={() => (open = !open)}
  groupClass="hl-subagents">
  {#each children as child (child.id)}
    {@const line = stateLine(child)}
    <li>
      <button type="button" class="hl-sess-row hl-subagent-row" class:needs={launchedState(child) === 'needs'}
        title={`${workerTitle(child.title) || 'Untitled sub-agent'}\n${line.text}`} onclick={() => openOne(child)}>
        <StateMark state={stateMark(child)} seed={child.id} approval={awaitsApproval(child)} />
        {#if child.emoji}<span class="hl-sess-emoji" aria-hidden="true">{child.emoji}</span>{/if}
        <span class="hl-sess-title"><span class="hl-sess-text">{workerTitle(child.title) || 'Untitled sub-agent'}</span></span>
        <span class={`hl-sess-sub ${line.tone}`}>{line.text}</span>
        <span class="hl-sess-time">{fmtTime(child.lastTurnEndedAt ?? child.updatedAt)}</span>
      </button>
    </li>
  {/each}
</HeaderGroup>
