<script lang="ts">
import type { SessionSummary } from '@howlness/protocol';
import { fmtTime, fmtUsd } from '../format';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let showArchived = $state(false);
let tempOpen = $state(false);
let menuFor = $state<string | null>(null);
/** The session whose conversation is loading (a long timeline can take a moment). */
let openingId = $state<string | null>(null);
/** The session an action (restore, delete) is running on. */
let busyId = $state<string | null>(null);

const orchestrator = $derived(store.orchestrator);
const work = $derived(store.workSessions);
const launched = $derived(work.filter((session) => orchestrator && session.launchedBy === orchestrator.id));
const plain = $derived(work.filter((session) => !orchestrator || session.launchedBy !== orchestrator.id));
const temporary = $derived(store.temporarySessions);
const archived = $derived(store.archivedSessions);

async function open(session: SessionSummary) {
  menuFor = null;
  if (store.sessionId === session.id && !store.draft) return;
  openingId = session.id;
  try {
    await store.selectSession(session.id);
  } finally {
    openingId = null;
  }
}

function start(kind: 'session' | 'orchestrator') {
  store.newSessionDraft(kind);
}

function stateDot(session: SessionSummary) {
  if (session.state === 'needs') return 'needs';
  if (session.state === 'running') return 'running';
  if (session.state === 'error') return 'error';
  return '';
}

async function action(session: SessionSummary, kind: 'archive' | 'restore' | 'delete' | 'orchestrator') {
  menuFor = null;
  if (kind === 'delete' && !window.confirm(`Delete ${session.title}?`)) return;
  busyId = session.id;
  try {
    if (kind === 'archive') await store.archiveSession(session.id, true);
    if (kind === 'restore') await store.archiveSession(session.id, false);
    if (kind === 'delete') await store.deleteSession(session.id);
    if (kind === 'orchestrator') await store.selectSession(session.id);
  } finally {
    busyId = null;
  }
}
</script>

<svelte:window
  onclick={(event) => {
    const target = event.target as HTMLElement | null;
    if (menuFor && target && !target.closest('.ws-head-menu')) menuFor = null;
  }}
  onkeydown={(event) => { if (event.key === 'Escape') menuFor = null; }} />

<aside class="ws-sessions" aria-label="Sessions">
  <div class="ws-sessions-head">
    <h3 class="ws-sessions-title">{showArchived ? 'Archived' : 'Sessions'}</h3>
    <span class="hz-head-actions">
      <button type="button" class="ws-btn-new" class:on={showArchived} aria-pressed={showArchived}
        title={showArchived ? 'Back to the sessions' : 'Sessions that were archived'}
        onclick={() => (showArchived = !showArchived)}>
        {#if showArchived}<Icon name="arrow-left" size={13} />Sessions{:else}<Icon name="archive" size={13} />Archived{#if archived.length} · {archived.length}{/if}{/if}
      </button>
    </span>
  </div>

  {#if showArchived}
    {#each archived as session (session.id)}
      <div class="ws-card" role="button" tabindex="0" onclick={() => void open(session)}
        onkeydown={(event) => { if (event.key === 'Enter' || event.key === ' ') void open(session); }}>
        {#if openingId === session.id}<Spinner size={11} />{:else}<span class="ws-state"></span>{/if}
        <span class="ws-card-body">
          <span class="ws-card-title">{session.title}</span>
          <span class="ws-card-meta">archived {fmtTime(session.archivedAt)} · {session.kind}</span>
        </span>
        <span class="ws-head-menu">
          <button type="button" class="ws-btn-tiny ws-btn-icon" title="Restore this session" aria-label="Restore"
            disabled={busyId === session.id}
            onclick={(event) => { event.stopPropagation(); void action(session, 'restore'); }}>
            {#if busyId === session.id}<Spinner size={11} />{:else}<Icon name="archive-restore" size={13} />{/if}
          </button>
          <button type="button" class="ws-btn-tiny ws-btn-icon" title="Delete this session for good" aria-label="Delete"
            disabled={busyId === session.id}
            onclick={(event) => { event.stopPropagation(); void action(session, 'delete'); }}>
            <Icon name="trash" size={13} />
          </button>
        </span>
      </div>
    {/each}
    {#if archived.length === 0}<p class="ws-faint small ws-group-empty">Nothing archived.</p>{/if}
  {:else}
    {#if orchestrator}
      <section class="ws-group" aria-label="Orchestrator">
        <header class="ws-group-head">
          <span class="ws-group-name"><Icon name="workflow" size={13} /> Orchestrator</span>
          <span class="ws-count">{fmtUsd(orchestrator.costUsd)}</span>
        </header>
        <button type="button" class="ws-card" class:on={store.sessionId === orchestrator.id} onclick={() => void open(orchestrator)}>
          {#if openingId === orchestrator.id}<Spinner size={11} />{:else}<span class={`ws-state ${stateDot(orchestrator)}`}></span>{/if}
          <span class="ws-card-body">
            <span class="ws-card-title">{orchestrator.title || 'Orchestrator'}</span>
            <span class="ws-card-meta">{orchestrator.state === 'running' ? 'working…' : orchestrator.state === 'needs' ? 'waiting for you' : `updated ${fmtTime(orchestrator.updatedAt)}`}</span>
          </span>
        </button>
      </section>
    {:else}
      <button type="button" class="ws-btn-small" style="margin:0 6px" title="A session that knows and drives the other sessions of this scope"
        onclick={() => start('orchestrator')}>
        <Icon name="workflow" size={14} />Start an orchestrator
      </button>
    {/if}

    {#if launched.length > 0}
      <section class="ws-group" aria-label="Launched by the orchestrator">
        <header class="ws-group-head"><span class="ws-group-name"><Icon name="orbit" size={13} /> Launched</span><span class="ws-count">{launched.length}</span></header>
        {#each launched as session (session.id)}
          <button type="button" class="ws-card" class:on={store.sessionId === session.id} onclick={() => void open(session)}>
            {#if openingId === session.id}<Spinner size={11} />{:else}<span class={`ws-state ${stateDot(session)}`}></span>{/if}
            <span class="ws-card-body">
              <span class="ws-card-title">{session.title}</span>
              <span class="ws-card-meta">{session.branch ?? 'clone'} · {fmtTime(session.updatedAt)}</span>
            </span>
          </button>
        {/each}
      </section>
    {/if}

    <section class="ws-group" aria-label="Work sessions">
      <header class="ws-group-head">
        <span class="ws-group-name">Work sessions</span>
        <span class="ws-count">{plain.length}</span>
        <button type="button" class="ws-btn-new" onclick={() => start('session')} title="Start a session in this repo or folder">
          <Icon name="plus" size={13} />New
        </button>
      </header>
      {#each plain as session (session.id)}
        <div class="hl-session-row">
          <button type="button" class="ws-card" class:on={store.sessionId === session.id} onclick={() => void open(session)}>
            {#if openingId === session.id}<Spinner size={11} />{:else}<span class={`ws-state ${stateDot(session)}`}></span>{/if}
            <span class="ws-card-body">
              <span class="ws-card-title">{session.title}</span>
              <span class="ws-card-meta">
                {session.presetName ?? 'Default'}{#if session.branch} · {session.branch}{/if} · {fmtTime(session.updatedAt)}
                {#if session.hasQuestions} · <span style="color: var(--warn)">needs you</span>{/if}
                {#if (session.queued ?? 0) > 0} · <span style="color: var(--primary)">{session.queued} queued</span>{/if}
                {#if session.goalStatus === 'blocked'} · <span style="color: var(--error)">blocked</span>{/if}
                {#if session.goalStatus === 'active'} · <span style="color: var(--primary)">goal</span>{/if}
                {#if (session.todosTotal ?? 0) > 0} · <span>{session.todosDone}/{session.todosTotal} steps</span>{/if}
              </span>
            </span>
            {#if (session.subagentsRunning ?? 0) > 0}<span class="ws-sa-badge" title="sub-agents working"><Icon name="git-fork" size={11} /> {session.subagentsRunning}</span>{/if}
            {#if session.costUsd > 0}<span class="ws-card-time">{fmtUsd(session.costUsd)}</span>{/if}
          </button>
          <span class="ws-head-menu">
            <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Session actions" title="Open, archive or delete"
              onclick={() => (menuFor = menuFor === session.id ? null : session.id)}>
              {#if busyId === session.id}<Spinner size={11} />{:else}<Icon name="more" size={14} stroke={2} />{/if}
            </button>
            {#if menuFor === session.id}
              <div class="ws-menu" role="menu">
                <button type="button" class="ws-menu-item" role="menuitem" onclick={() => void open(session)}>
                  <Icon name="message-square" size={14} />Open
                </button>
                <button type="button" class="ws-menu-item" role="menuitem" onclick={() => action(session, 'archive')}>
                  <Icon name="archive" size={14} />Archive
                </button>
                <button type="button" class="ws-menu-item danger" role="menuitem" onclick={() => action(session, 'delete')}>
                  <Icon name="trash" size={14} />Delete…
                </button>
              </div>
            {/if}
          </span>
        </div>
      {/each}
      {#if plain.length === 0}<p class="ws-faint small ws-group-empty">No session yet. Start one with <strong>New</strong>.</p>{/if}
    </section>

    {#if temporary.length > 0}
      <section class="ws-group ws-group-temp" aria-label="Temporary sessions">
        <header class="ws-group-head">
          <button type="button" class="ws-temp-toggle" aria-expanded={tempOpen} onclick={() => (tempOpen = !tempOpen)}>
            <Icon name={tempOpen ? 'chevron-down' : 'chevron-right'} size={12} /> Temporary
          </button>
          <span class="ws-count">{temporary.length}</span>
        </header>
        {#if tempOpen}
          {#each temporary as session (session.id)}
            <button type="button" class="ws-card" class:on={store.sessionId === session.id} onclick={() => void open(session)}>
              {#if openingId === session.id}<Spinner size={11} />{:else}<span class={`ws-state ${stateDot(session)}`}></span>{/if}
              <span class="ws-card-body">
                <span class="ws-card-title">{session.title}</span>
                <span class="ws-card-meta">run session · {fmtTime(session.updatedAt)}</span>
              </span>
            </button>
          {/each}
        {/if}
      </section>
    {/if}
  {/if}
</aside>

<style>
  .hl-session-row { display: flex; align-items: center; gap: 2px; }
  .hl-session-row .ws-card { flex: 1; min-width: 0; }
  .ws-card.on { border-color: var(--primary); background: #2a2413; }
  .ws-state { width: 7px; height: 7px; border: 1px solid var(--faint); flex: 0 0 7px; }
  .ws-state.running { background: var(--info); border-color: var(--info); animation: hl-pulse 1.6s infinite; }
  .ws-state.needs { background: var(--warn); border-color: var(--warn); }
  .ws-state.error { background: var(--error); border-color: var(--error); }
</style>
