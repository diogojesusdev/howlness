<script lang="ts">
import type { ChangeDetail, SessionSummary } from '@howlness/protocol';
import { fmtTime } from '../format';
import { store } from '../store.svelte';

/** A change's sessions grouped by stage (stage order, newest first), with live state from the store. */
let { detail, onOpen }: { detail: ChangeDetail; onOpen: (sessionId: string) => void } = $props();

const groups = $derived.by(() => {
  const order = detail.actions.map((action) => action.name);
  const byStage = new Map<string, SessionSummary[]>();
  for (const session of detail.sessions) {
    const live = store.session(session.id) ?? session;
    const key = live.openspec?.stage ?? (live.kind === 'orchestrator' ? 'Orchestrator' : '');
    byStage.set(key, [...(byStage.get(key) ?? []), live]);
  }
  return [...byStage.entries()]
    .sort(([a], [b]) => (a === 'Orchestrator' ? -1 : a ? order.indexOf(a) : 99) - (b === 'Orchestrator' ? -1 : b ? order.indexOf(b) : 99))
    .map(([stage, sessions]) => ({ stage: stage || 'Change', sessions }));
});
</script>

{#if detail.sessions.length === 0}
  <p class="ws-faint small">No sessions for this change yet. Start a stage above.</p>
{/if}
{#each groups as group (group.stage)}
  <div class="os-sess-group">
    <div class="os-tasks-section">{group.stage}</div>
    <ul class="os-sess-list">
      {#each group.sessions as session (session.id)}
        <li>
          <button type="button" class="os-row os-sess" class:dim={!!session.archivedAt} class:on={store.sessionId === session.id}
            onclick={() => onOpen(session.id)} title={`Open ${session.title}`}>
            <span class={`ws-status ${session.state === 'error' ? 'failed' : session.state}`}></span>
            <span class="os-row-main">
              <span class="os-row-title">{session.emoji ? `${session.emoji} ` : ''}{session.title}</span>
              <span class="os-row-sub">{session.presetName ?? session.presetId ?? ''} · {session.state}{session.archivedAt ? ' · archived' : ''}</span>
            </span>
            <span class="os-row-count" title={session.updatedAt}>{fmtTime(session.updatedAt)}</span>
          </button>
        </li>
      {/each}
    </ul>
  </div>
{/each}
