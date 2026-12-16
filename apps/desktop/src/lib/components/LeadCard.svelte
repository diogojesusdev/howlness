<script lang="ts">
import type { Snippet } from 'svelte';
import type { Scope, SessionSummary } from '@howlness/protocol';
import { fmtTime, fmtUsd } from '../format';
import { awaitsApproval, findChangeMaster, findOrchestrator, launchedSessions, launchedState, leadBlockRows, leadIsEmpty, leadRole, stateMark, stageSessionTitle, waitingFor, workerTitle, type LeadRole } from '../orchestration';
import type { RailGroup } from '../railGroups';
import { store } from '../store.svelte';
import { clearedAt } from '../clearedView.svelte';
import { isUnread } from '../sessionsSeen';
import { liveState, openChangeMaster } from '../openspec/openspec.svelte';
import { cardLine } from '../openspec/sessionList';
import { stageClass, stageIcon } from '../openspec/stageStyle';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import StateMark from './StateMark.svelte';

/**
 * A lead session's card at the top of the rail: the workspace's orchestrator (no `group`, purple, under the
 * workspace header) or a change's change master (with its `group`, teal, first in the change's group). Both are
 * always listed and cannot be deleted. Until one was used there is no session behind the card: opening it makes
 * the session (the engine never makes a second), so there is no "Start" step. Right under the card are the
 * sessions it launched or messaged.
 */
/**
 * The rail's multi-select, handed down so the block's rows tick with the ordinary session rows below it: one
 * `selecting` mode, one set of ids, and the rail's own start/toggle so both places stay in step (and the rail's
 * bulk bar and its confirmation do the deleting).
 */
let {
  scope, group, rowMenu, selecting = false, selectedIds = [], onPick, onToggleSelected,
}: {
  scope: Scope;
  group?: RailGroup;
  rowMenu?: Snippet<[SessionSummary]>;
  selecting?: boolean;
  selectedIds?: string[];
  onPick?: (id: string) => void;
  onToggleSelected?: (id: string) => void;
} = $props();

let busy = $state(false);
const everySession = $derived(store.app?.sessions ?? []);
const role = $derived<LeadRole>(group ? 'change master' : 'orchestrator');
const master = $derived(role === 'change master');
const session = $derived(group ? findChangeMaster(everySession, scope.id, group.key) : findOrchestrator(everySession, scope.id));
const runState = $derived(session ? liveState(session) : null);
const active = $derived(!!session && store.sessionId === session.id && !store.draft);
const driving = $derived(session ? waitingFor(session, everySession) : []);
const dot = $derived(session ? runState ?? (driving.length > 0 ? 'running' : stateMark(session)) : '');
const line = $derived(session ? cardLine(session, everySession) : { text: '', tone: '' as const });
const launched = $derived(session ? launchedSessions(session, everySession) : []);
/** The block's rows: the lead's own sub-agents first, then each session it launched with its sub-agents under it. */
const block = $derived(session ? leadBlockRows(session, everySession) : []);
const label = $derived(master ? 'Change master' : 'Orchestrator');
/** It finished a turn the user has not read: the card is louder, as an ordinary session row is. */
const unread = $derived(!!session && isUnread(session, store.seenSessions(session.scopeId)));
/** No prompt yet, or all of them hidden by "Clear visually": the card says so, so an unused lead is told from a used one. */
const empty = $derived(leadIsEmpty(session, clearedAt(session?.id)));
const emptyHint = $derived(!session || !session.requestAt
  ? `Empty: nothing was asked of the ${label.toLowerCase()} yet`
  : `Empty: the view was cleared (the ${label.toLowerCase()} still remembers the conversation; "Show them" in the chat brings it back)`);
const about = $derived(master
  ? `Handles everything inside ${group?.key ?? 'this change'}: asks, plans and runs its stages, and hands what lies outside it to the orchestrator`
  : `Sees every session${scope.openspec ? ', change' : ''} and repo of ${scope.label}: ask it anything, or have it delegate to ${scope.openspec ? 'the change masters and to ' : ''}new sessions`);

async function open() {
  if (busy) return;
  busy = true;
  try {
    if (session) {
      if (unread) store.markSessionSeen(session);
      await store.openSession(scope.id, session.id);
    }
    else if (group) await openChangeMaster(scope.id, group.key);
    else await store.openOrchestrator(scope.id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
  }
}

/** A launched row: in selecting mode it toggles its tick, otherwise it opens the session. */
const activate = (item: SessionSummary) => {
  if (selecting) onToggleSelected?.(item.id);
  else void store.openSession(item.scopeId, item.id);
};
</script>

<div class="ws-card ws-lead os-lead-card" class:master class:selected={active} class:needs={runState === 'needs'} class:empty class:unread
  role="button" tabindex="0"
  aria-label={`Open the ${label.toLowerCase()} of ${group?.key ?? scope.label}${empty ? ' (empty)' : ''}${unread ? ' (new answer)' : ''}`}
  title={[empty ? emptyHint : '', line.text, session ? `Last active ${fmtTime(session.state === 'running' ? session.updatedAt : session.lastTurnEndedAt ?? session.updatedAt)}` : '', about].filter(Boolean).join('\n')}
  onclick={() => void open()}
  onkeydown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void open(); } }}>
  <span class="hz-sess-mark">{#if busy}<Spinner size={10} />{:else}<StateMark state={dot} check={false} unread={dot === 'done' && unread} seed={session?.id ?? ''} approval={!!session && awaitsApproval(session)} />{/if}</span>
  <span class="os-lead-name ws-lead-name"><Icon name={master ? 'target' : 'workflow'} size={12} />{label}</span>
  {#if empty}
    <span class="os-lead-empty">empty</span>
  {/if}
  {#if session && session.costUsd > 0}<span class="ws-credits" title="What this conversation has cost so far">{fmtUsd(session.costUsd)}</span>{/if}
  {#if session}
    <!-- The new tag and the ⋯ share one slot, so the card keeps its height. The menu is a control of its own:
         its clicks and keys must not open the card. Only an existing session has anything to act on. The age is in the card's tooltip. -->
    <span class="os-lead-right" role="presentation" onclick={(event) => event.stopPropagation()} onkeydown={(event) => event.stopPropagation()}>
      {#if unread}<span class="os-lead-new" title="New answer you have not read">new</span>{/if}
      {#if rowMenu}<span class="os-lead-menu">{@render rowMenu(session)}</span>{/if}
    </span>
  {/if}
</div>

{#if block.length > 0}
  <div class={`ws-launched ${master ? 'lead-master' : 'lead-orchestrator'}`} role="group" aria-label={`Sessions launched by the ${label.toLowerCase()}, and their sub-agents`}>
    <div class="ws-launched-head">
      <!-- A lead with no launches yet still shows the sub-agents it spawned: they run inside it, not at workspace level. -->
      <span>{launched.length ? `↳ Launched by the ${label.toLowerCase()}` : `↳ Sub-agents of the ${label.toLowerCase()}`}</span>
      <!-- Only what it launched counts here: a sub-agent is a worker of a session, not another launch. -->
      {#if launched.length}<span class="ws-launched-count">{launched.length}</span>{/if}
    </div>
    {#each block as row (row.session.id)}
      {@const item = row.session}
      {@const stage = item.openspec?.stage ?? null}
      {@const itemRole = leadRole(item)}
      {@const name = row.worker ? workerTitle(item.title) : itemRole ? item.openspec?.change ?? ''
        : stage ? stageSessionTitle(item.title, item.openspec?.change, stage) || item.title : item.title}
      {@const state = launchedState(item)}
      {@const checked = selecting && selectedIds.includes(item.id)}
      <!-- The row is a container, not a button: its checkbox and its ⋯ menu are real buttons of their own, and a
           button may not contain buttons. The open control is the row's own body, so a click anywhere on it still
           opens the session and Enter/Space work from the keyboard. -->
      <div class="ws-launched-row" class:worker={row.worker} class:nested={row.depth > 0} class:staged={!!stage} class:selecting class:checked={checked}
        class:selected={!selecting && store.sessionId === item.id} class:needs={state === 'needs'}
        style={`--ws-depth: ${row.depth}`}>
        {#if selecting}
          <!-- In selecting mode the tick is the checkbox, so it is a control of its own: a span there looked like a
               checkbox and did nothing, which made every row but the first unselectable. -->
          <button type="button" class="ws-launched-check-btn" aria-pressed={checked}
            aria-label={`${checked ? 'Deselect' : 'Select'} ${item.title || 'Untitled session'}`}
            title={checked ? 'Deselect this session' : 'Select this session'}
            onclick={() => onToggleSelected?.(item.id)}>
            <span class="ws-launched-check" class:on={checked} aria-hidden="true">{#if checked}<Icon name="check" size={10} stroke={3} />{/if}</span>
          </button>
        {:else if onPick}
          <button type="button" class="ws-launched-pick" aria-label={`Select ${item.title || 'Untitled session'}`} title="Select this session"
            draggable="false" onclick={() => onPick(item.id)}><span class="ws-launched-check"></span></button>
        {/if}
        <button type="button" class="ws-launched-open"
          title={row.worker
            ? `${item.title} · sub-agent${stage ? ` · ${stage}` : ''}${cardLine(item, everySession).text ? ` · ${cardLine(item, everySession).text}` : ''}`
            : [item.title, cardLine(item, everySession).text, `Last active ${fmtTime(item.state === 'running' ? item.updatedAt : item.lastTurnEndedAt ?? item.updatedAt)}`].join('\n')}
          aria-label={row.worker ? `Open the sub-agent ${workerTitle(item.title)}` : `Open ${item.title || 'Untitled session'}`}
          aria-pressed={selecting ? checked : undefined}
          aria-current={!selecting && store.sessionId === item.id ? 'true' : undefined}
          onclick={() => activate(item)}>
          <span class="hz-sess-mark">
            {#if row.worker}<Icon name="git-fork" size={10} class="ws-launched-fork" />{/if}
            <StateMark state={stateMark(item)} check={false} seed={item.id} approval={awaitsApproval(item)} />
          </span>
          {#if stage}
            <span class="ws-launched-label">
              <span class="ws-launched-title">{name || 'Untitled session'}</span>
              <span class={`ws-stage-tag ws-launched-stage ${stageClass(stage)}`}>{#if stageIcon(stage)}<span class="os-tag-ico" aria-hidden="true">{stageIcon(stage)}</span>{/if}{stage}</span>
            </span>
          {:else}
            {#if !row.worker && itemRole}
              <span class="ws-stage-tag ws-lead-tag" class:master={itemRole === 'change master'}>{itemRole}</span>
            {/if}
            <span class="ws-launched-title">{name}</span>
          {/if}
        </button>
        {#if rowMenu}{@render rowMenu(item)}{/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .os-tag-ico { margin-right: 3px; }
  /* The launched rows' ⋯ menu (drawn by the rail) shows only while its row is hovered, focused or open. */
  .ws-launched-row :global(.hz-sess-menu) { flex: none; display: flex; align-self: stretch; margin-right: -4px; }
  .ws-launched-row :global(.hz-sess-more) { width: 20px; }
  .ws-launched-row:hover :global(.hz-sess-more), .ws-launched-row:focus-within :global(.hz-sess-more), .ws-launched-row :global(.hz-sess-more[aria-expanded='true']) { opacity: 1; }
  /* The open control spans the session's label; the tick and menu are separate controls. */
  .ws-launched-open { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 6px; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .ws-launched-open:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  .hz-sess-mark { flex: none; display: flex; align-items: center; justify-content: center; width: 8px; height: 17px; }
  /* A block row's leading slot holds the fork (workers) and the state mark; it is hidden under the tick on hover. */
  .ws-launched-row .hz-sess-mark { width: auto; gap: 5px; }
  .ws-launched-row.staged { padding-bottom: 2px; }
  .ws-launched-row.staged::after { top: 9px; }
  .ws-launched-row.staged:last-child::before { bottom: calc(100% - 9px); }
  .ws-launched-row.staged .hz-sess-mark { min-width: 8px; }
  .ws-launched-row.staged .ws-launched-open, .ws-launched-row.staged .ws-launched-check-btn { align-self: start; align-items: flex-start; }
  .ws-launched-label { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .ws-launched-stage { align-self: flex-start; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .os-lead-card { width: 100%; min-width: 0; margin: 1px 0 2px; padding: 3px 6px 3px 8px; gap: 6px; align-items: center; }
  .os-lead-name { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; }
  /* A lead with no conversation (never asked, or its view cleared) reads as quiet: dashed edge, softer name, "empty". */
  .os-lead-empty { flex: none; font-size: 10px; letter-spacing: 0.04em; color: var(--faint); font-style: italic; }
  /* Empty is quiet by its dashed edge and softer name, not by a tint: no ambient fill on a lead card. */
  .os-lead-card.empty { box-shadow: none; }
  .os-lead-card.empty :global(.ws-lead-name) { opacity: 0.6; }
  .os-lead-card.empty.selected { background: color-mix(in srgb, var(--lead) 9%, #2a241f); }
  /* Unread: the same loud accent fill, wide bar and bright bold name as an unread session row in the rail. */
  .os-lead-card.unread:not(.selected) { border-style: solid; box-shadow: inset 5px 0 0 var(--accent); background: color-mix(in srgb, var(--accent) 22%, transparent); animation: os-lead-unread-in 1.6s ease-out 1; }
  .os-lead-card.unread :global(.ws-lead-name) { color: #fff6e6; font-weight: 700; opacity: 1; }
  .os-lead-new { flex: none; padding: 0 5px; background: var(--accent); color: #1b1710; font: 700 9.5px/15px var(--mono); text-transform: uppercase; letter-spacing: .06em; }
  @keyframes os-lead-unread-in {
    0% { background: color-mix(in srgb, var(--accent) 60%, transparent); }
    100% { background: color-mix(in srgb, var(--accent) 22%, transparent); }
  }
  @media (prefers-reduced-motion: reduce) { .os-lead-card.unread { animation: none !important; } }
  /* The tag, the age and the ⋯ menu share one slot (no extra height). The menu replaces the age and the tag when the
     card is hovered, focused or has its menu open, and is always in the tab order. */
  .os-lead-right { flex: none; display: grid; grid-template-columns: auto; align-items: center; justify-items: end; }
  .os-lead-right > .os-lead-new { grid-area: 1 / 1; }
  .os-lead-right > .os-lead-menu { grid-area: 1 / 1; display: flex; justify-content: flex-end; opacity: 0; pointer-events: none; }
  .os-lead-card:hover .os-lead-menu, .os-lead-card:focus-within .os-lead-menu, .os-lead-card:has(:global(.ws-menu)) .os-lead-menu, .os-lead-card:has(:global(.hz-sess-more[aria-expanded='true'])) .os-lead-menu { opacity: 1; pointer-events: auto; }
  .os-lead-card:hover .os-lead-right > :not(.os-lead-menu), .os-lead-card:focus-within .os-lead-right > :not(.os-lead-menu), .os-lead-card:has(:global(.ws-menu)) .os-lead-right > :not(.os-lead-menu), .os-lead-card:has(:global(.hz-sess-more[aria-expanded='true'])) .os-lead-right > :not(.os-lead-menu) { visibility: hidden; }
  .os-lead-menu :global(.hz-sess-more) { opacity: 1; width: 20px; }
  .os-lead-card:has(:global(.ws-menu)) { position: relative; z-index: 25; }
</style>
