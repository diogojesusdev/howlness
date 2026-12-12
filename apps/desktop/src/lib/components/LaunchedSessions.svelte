<script lang="ts">
import Button from '../ui/Button.svelte';
import type { SessionSummary } from '@howlness/protocol';
import { fmtTime } from '../format';
import { launchedLine, launchedSessions, launchedState, leadRole, stateMark, waitingFor } from '../orchestration';
import { store } from '../store.svelte';
import ContactMark from './ContactMark.svelte';
import Icon from './Icon.svelte';
import StateMark from './StateMark.svelte';

/**
 * Under an orchestrator's chat header: "Orchestrating… waiting for …" while
 * sessions it started or messaged work or wait for the user, and the compact
 * list of those sessions (MAI's `LaunchedSessions`): state, name, the last
 * result once finished; a click opens one.
 */
let { orchestrator }: { orchestrator: SessionSummary } = $props();

let open = $state(false);
let showAll = $state(false);

const sessions = $derived(store.app?.sessions ?? []);
const current = $derived(launchedSessions(orchestrator, sessions));
const every = $derived(launchedSessions(orchestrator, sessions, { all: true }));
const shown = $derived(showAll ? every : current);
const waiting = $derived(waitingFor(orchestrator, sessions));
const idle = $derived(orchestrator.state !== 'running');

const openOne = (session: SessionSummary) => void store.openSession(session.scopeId, session.id);
</script>

{#if every.length > 0}
  <div class="hl-launched" role="group" aria-label="Sessions launched by the orchestrator">
    {#if waiting.length > 0 && idle}
      <div class="hl-orch-wait" role="status">
        <span class="ws-status running"></span>
        <span>Orchestrating… waiting for</span>
        {#each waiting as session, index (session.id)}
          <button type="button" class="hl-orch-link" title={`Open ${session.title}`} onclick={() => openOne(session)}>
            {session.title}{launchedState(session) === 'needs' ? ' (needs you)' : ''}</button>{index < waiting.length - 1 ? ',' : ''}
        {/each}
      </div>
    {/if}
    <div class="hl-launched-head">
      <button type="button" class="hl-launched-toggle" aria-expanded={open} onclick={() => (open = !open)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} />
        <Icon name="orbit" size={11} />
        <span>Launched by this {leadRole(orchestrator) ?? 'orchestrator'}</span>
        <span class="hz-sess-count">{shown.length}</span>
      </button>
      {#if every.length > current.length}
        <Button size="sm" onclick={() => (showAll = !showAll)}>
          {showAll ? 'Only this request' : `Show earlier (${every.length - current.length})`}
        </Button>
      {/if}
    </div>
    {#if open}
      {#if shown.length === 0}
        <p class="ws-faint small hl-launched-none">Nothing launched for your last message yet.</p>
      {:else}
        <ul class="hl-launched-list">
          {#each shown as session (session.id)}
            {@const line = launchedLine(session)}
            <li>
              <button type="button" class="hl-launched-row" class:needs={launchedState(session) === 'needs'}
                title={`${session.title}\n${line.text}`} onclick={() => openOne(session)}>
                <StateMark state={stateMark(session)} seed={session.id} />
                {#if session.emoji}<span class="hl-launched-emoji" aria-hidden="true">{session.emoji}</span>{/if}
                <span class="hl-launched-title"><span class="hl-launched-text">{session.title || 'Untitled session'}</span>{#if session.contact}<ContactMark {session} />{/if}</span>
                <span class={`hl-launched-sub ${line.tone}`}>{line.text}</span>
                <span class="hl-launched-time">{fmtTime(session.lastTurnEndedAt ?? session.updatedAt)}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .hl-launched { display: grid; gap: 3px; margin-top: 2px; }
  .hl-orch-wait { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; font-size: 12px; color: #a4c04a; }
  .hl-orch-link { border: 0; padding: 0; background: none; color: inherit; font: inherit; text-decoration: underline; cursor: pointer; }
  .hl-launched-head { display: flex; align-items: center; gap: 6px; }
  .hl-launched-toggle { display: inline-flex; align-items: center; gap: 5px; border: 0; padding: 1px 0; background: none; color: var(--muted); font: 10.5px var(--mono); text-transform: uppercase; letter-spacing: .05em; cursor: pointer; }
  .hl-launched-none { margin: 0 0 0 18px; }
  .hl-launched-list { list-style: none; margin: 0; padding: 0 0 0 14px; display: grid; gap: 1px; max-height: 168px; overflow-y: auto; }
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
