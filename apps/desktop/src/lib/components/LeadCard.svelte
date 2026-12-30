<script lang="ts">
import type { Snippet } from 'svelte';
import type { Scope, SessionSummary } from '@howlness/protocol';
import { fmtTime, fmtUsd, totalUsd } from '../format';
import { sessionAge } from '../sessionAge.svelte';
import { awaitsApproval, launchedState, leadIsEmpty, leadRole, leadTitle, stateMark, waitingFor, type LeadRole } from '../orchestration';
import type { RailGroup } from '../railGroups';
import { isPickClick } from '../railSelection';
import { store } from '../store.svelte';
import { clearedAt } from '../clearedView.svelte';
import { isUnread } from '../sessionsSeen';
import { liveState, openChangeMaster } from '../openspec/openspec.svelte';
import { cardLine } from '../openspec/sessionList';
import { isOpenSpecStage, stageChipClass, stageClass, stageIconName } from '../openspec/stageStyle';
import { railRepos } from '../openspec/railRepos.svelte';
import { rowSubject, shortSessionTitle, shortSubject } from '../openspec/repoGroups';
import Icon from './Icon.svelte';
import SelectionTick from './SelectionTick.svelte';
import SubagentMark from './SubagentMark.svelte';
import Spinner from './Spinner.svelte';
import StateMark from './StateMark.svelte';

/**
 * A lead session's card in the rail: the workspace's Workspace Master (no `group`, purple, under the workspace header)
 * or a change's Change Master (with its `group`, teal, the banner at the top of the change's card). Both are always
 * listed and cannot be deleted. Until one was used there is no session behind the card: opening it makes the session
 * (the engine never makes a second), so there is no "Start" step. The Workspace Master's card is followed by the block
 * of sessions it launched; a Change Master's launched sessions sit in its change's tiles, with the other sessions of the
 * change, so the change card keeps one grid.
 */
/**
 * The rail's multi-select, handed down so the block's rows tick with the ordinary session rows below it: one
 * `selecting` mode, one set of ids, and the rail's own start/toggle so both places stay in step (and the rail's
 * bulk bar and its confirmation do the deleting).
 */
let {
  scope, group, rowMenu, changeMeta, onActivate, selecting = false, selectedIds = [], onPick, onToggleSelected,
}: {
  scope: Scope;
  group?: RailGroup;
  rowMenu?: Snippet<[SessionSummary]>;
  /** The change's own meta row (sprint id/status/Jira/+ tools), folded into the Change Master banner. */
  changeMeta?: Snippet;
  /** What the card does before opening the lead itself: a change card expands and picks its change. */
  onActivate?: () => void;
  selecting?: boolean;
  selectedIds?: string[];
  onPick?: (id: string, event?: MouseEvent) => void;
  onToggleSelected?: (id: string, event?: MouseEvent) => void;
} = $props();

let busy = $state(false);
/** The app's one compiled view of the session list: cards read it instead of walking every session each time. */
const index = $derived(store.sessionIndex);
/** A stage run a newer run of the same stage replaced is struck through. */
const superseded = $derived(index.superseded);
const everySession = $derived(index.all);
const role = $derived<LeadRole>(group ? 'change master' : 'workspace-master');
const master = $derived(role === 'change master');
const session = $derived(group ? index.changeMaster(scope.id, group.key) : index.workspaceMaster(scope.id));
const runState = $derived(session ? liveState(session) : null);
const active = $derived(!!session && store.sessionId === session.id && !store.draft);
const dot = $derived(session
  ? runState ?? (master && waitingFor(session, everySession).length > 0 ? 'running' : stateMark(session))
  : '');
const line = $derived(session ? cardLine(session, everySession) : { text: '', tone: '' as const });
const launched = $derived(session ? index.launched(session) : []);
/** Sub-agents working or waiting for the user, by spawner: the mark on the lead's card and on each launched row. */
const subagentActivity = $derived(index.subagentActivity);
/** The block's rows: each session the lead launched, but not a draft's session that the rail is drawing in its place. */
const block = $derived((session ? index.blockRows(session) : []).filter((row) => row.session.id !== store.draftSession?.id));
const label = $derived(master ? 'Change Master' : 'Workspace Master');
/** It finished a turn the user has not read: the card is louder, as an ordinary session row is. */
const unread = $derived(!!session && isUnread(session, store.seenSessions(session.scopeId)));
/** No prompt yet, or all of them hidden by "Clear visually": the card says so, so an unused lead is told from a used one. */
const empty = $derived(leadIsEmpty(session, clearedAt(session?.id)));
const emptyHint = $derived(!session || !session.requestAt
  ? `Empty: nothing was asked of the ${label} yet`
  : `Empty: the view was cleared (the ${label} still remembers the conversation; "Show them" in the chat brings it back)`);
const about = $derived(master
  ? group?.leadReadOnly
    ? `Answers what ${group.key} delivered and what follow-ups remain; the change is archived, so its stages cannot run`
    : `Handles everything inside ${group?.key ?? 'this change'}: asks, plans and runs its stages, and hands what lies outside it to the Workspace Master`
  : `Sees every session${scope.openspec ? ', change' : ''} and repo of ${scope.label}: ask it anything, or have it delegate to ${scope.openspec ? 'the Change Masters and to ' : ''}new sessions`);
const cost = $derived(session && totalUsd(session.costUsd, session.credits) > 0 ? fmtUsd(totalUsd(session.costUsd, session.credits)) : null);
/** The Workspace Master shows its own conversation's spend; a Change Master shows the whole change's total spend. */
const shownCost = $derived(master ? group?.cost ?? null : cost);
/** The card has no subtitle line: its state, activity/last reply and empty hint stay in the title and accessible name. */
const stateHint = $derived(empty ? ' (empty)' : line.text ? ` (${line.text})` : '');
const cardTitle = $derived([empty ? emptyHint : '', line.text, session ? `Last active ${fmtTime(session.state === 'running' ? session.updatedAt : session.lastTurnEndedAt ?? session.updatedAt)}` : '', about, master && cost ? `This Change Master spent ${cost}` : ''].filter(Boolean).join('\n'));

async function activateCard() {
  if (busy) return;
  onActivate?.();
  await open();
}

async function open() {
  if (busy) return;
  busy = true;
  try {
    if (session) {
      if (unread) store.markSessionSeen(session);
      await store.openSession(scope.id, session.id);
    }
    else if (group) await openChangeMaster(scope.id, group.key);
    else await store.openWorkspaceMaster(scope.id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
  }
}

/** A launched row: in selecting mode it toggles its tick, with Shift or Ctrl/Cmd held it starts selecting, otherwise it opens the session. */
const activate = (item: SessionSummary, event: MouseEvent) => {
  if (selecting) onToggleSelected?.(item.id, event);
  else if (onPick && isPickClick(event)) onPick(item.id, event);
  else void store.openSession(item.scopeId, item.id);
};
</script>

<!-- The whole card opens the lead (a Change Master card also expands and picks its change): one clickable container, one
     keyboard-focusable main control and the small exception buttons (⋯, Jira, +) that stop propagation. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="ws-card ws-lead os-lead-card" class:master class:selected={active} class:needs={runState === 'needs'} class:empty class:unread
  onclick={() => void activateCard()}>
  <div class="os-lead-top">
    <button type="button" class="os-lead-main"
      aria-label={`Open the ${label} of ${group?.key ?? scope.label}${stateHint}${unread ? ' (new answer)' : ''}`}
      title={cardTitle}>
      <span class="os-lead-avatar-wrap">
        <span class="os-lead-avatar" aria-hidden="true">◎</span>
        {#if busy || (dot && dot !== 'done') || (dot === 'done' && unread)}
          <span class="hz-sess-mark os-lead-mark">{#if busy}<Spinner size={10} />{:else}<StateMark state={dot} check={false} unread={dot === 'done' && unread} seed={session?.id ?? ''} approval={!!session && awaitsApproval(session)} />{/if}</span>
        {/if}
      </span>
      <span class="os-lead-heading">
        <span class="os-lead-name ws-lead-name">{label}</span>
      </span>
    </button>
    <span class="os-lead-side">
      {#if session}<SubagentMark activity={subagentActivity.get(session.id)} />{/if}
      {#if session}
        <!-- The new tag and the ⋯ share one slot, so the card keeps its height. Only the menu stops the card click. -->
        <span class="os-lead-right" role="presentation">
          {#if unread}<span class="os-lead-new" data-tip="New answer you have not read">new</span>{/if}
          {#if rowMenu}<span class="os-lead-menu" role="presentation" onclick={(event) => event.stopPropagation()} onkeydown={(event) => event.stopPropagation()}>{@render rowMenu(session)}</span>{/if}
        </span>
      {/if}
      {#if shownCost}<span class="os-lead-cost ws-credits" data-tip={master ? 'Spent by every session of this change, archived and deleted ones included' : 'What this conversation has cost so far'}>{shownCost}</span>{/if}
    </span>
  </div>
  {#if master && changeMeta}
    <div class="os-lead-meta">{@render changeMeta()}</div>
  {/if}
</div>

{#if !master && block.length > 0}
  <div class="ws-launched lead-workspace-master" role="group" aria-label={`Sessions launched by the ${label}`}>
    {#each block as row (row.session.id)}
      {@const item = row.session}
      {@const stage = item.openspec?.stage ?? null}
      {@const itemRole = leadRole(item)}
      {@const name = itemRole ? item.openspec?.change ?? '' : item.title}
      {@const shownTitle = shortSessionTitle(item, item.openspec?.change ? railRepos.names(scope.id, item.openspec.change) : null)}
      {@const state = launchedState(item)}
      {@const checked = selecting && selectedIds.includes(item.id)}
      <!-- The row is a container, not a button: its checkbox and its ⋯ menu are real buttons of their own, and a
           button may not contain buttons. The open control is the row's own body, so a click anywhere on it still
           opens the session and Enter/Space work from the keyboard. -->
      <div class="ws-launched-row" class:bead={!!stage || !!item.emoji} class:pickable={selecting || !!onPick} class:selecting class:checked={checked}
        class:selected={!selecting && store.sessionId === item.id} class:needs={state === 'needs'}
        data-pick-id={selecting || onPick ? item.id : undefined} data-pick-scope={scope.id}>
        {#if selecting}
          <!-- The tick is drawn in the state mark's slot and this row's own body is the checkbox: one control, the
               same square the hover pick shows, and the title keeps its place. -->
          <span class="ws-launched-tick" aria-hidden="true"><SelectionTick {checked} /></span>
        {:else if onPick}
          <button type="button" class="ws-launched-pick" aria-label={`Select ${item.title || 'Untitled session'}`} data-tip="Select this session"
            draggable="false" onclick={(event) => onPick(item.id, event)}><SelectionTick /></button>
        {/if}
        <button type="button" class="ws-launched-open"
          role={selecting ? 'checkbox' : undefined}
          aria-checked={selecting ? checked : undefined}
          data-tip={[shownTitle, cardLine(item, everySession).text, `Last active ${fmtTime(item.state === 'running' ? item.updatedAt : item.lastTurnEndedAt ?? item.updatedAt)}`].join('\n')}
          aria-label={selecting ? `${checked ? 'Deselect' : 'Select'} ${shownTitle || 'Untitled session'}` : `Open ${shownTitle || 'Untitled session'}`}
          aria-current={!selecting && store.sessionId === item.id ? 'true' : undefined}
          onclick={(event) => activate(item, event)}>
          <!-- What the session is (its stage's icon or its emoji) is a bead on the Master's thread; a session with neither
               hangs from it on a short elbow. -->
          <span class="hz-sess-mark" aria-hidden="true">
            {#if stage}<span class={`ws-launched-glyph ${stageClass(stage)}`}><Icon name={stageIconName(stage)!} size={13} stroke={2} /></span>{:else if item.emoji}{item.emoji}{/if}
          </span>
          {#if stage}
            <span class={`ws-stage-tag ws-launched-stage ${stageChipClass(stage)}`} class:superseded={superseded.has(item.id)} class:hz-stage-official={isOpenSpecStage(stage)} data-tip={superseded.has(item.id) ? 'Replaced by a newer run of this stage' : undefined}>{stage}</span>
            <span class="ws-launched-subject">{item.openspec?.subject ? rowSubject(item.openspec.change ? shortSubject(item.openspec.subject, railRepos.names(scope.id, item.openspec.change) ?? new Map()) : item.openspec.subject) : ''}</span>
          {:else}
            {#if itemRole}
              <span class="ws-stage-tag ws-lead-tag" class:master={itemRole === 'change master'}>{leadTitle(itemRole)}</span>
            {/if}
            <span class="ws-launched-title">{name}</span>
          {/if}
          <SubagentMark activity={subagentActivity.get(item.id)} />
          {#if stateMark(item)}<span class="ws-launched-state"><StateMark state={stateMark(item)} check={false} seed={item.id} approval={awaitsApproval(item)} /></span>{/if}
          <!-- No title on a stage session: when it last did something says which run it is. -->
          <span class="ws-launched-age" class:superseded={!!stage && superseded.has(item.id)}>{sessionAge(item)}</span>
        </button>
        {#if rowMenu}{@render rowMenu(item)}{/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  /* Both leads are one plain row: the round ◎ avatar in the rail's leading slot (--slot, set by ScopeRail) and the role
     in its hue. The Workspace Master has no surface of its own; the Change Master is the change card's top band, a flat
     wash of teal, with the change's own meta row (name/tasks/Jira/+) under the role, on the role's text edge. */
  .os-lead-card.ws-lead {
    --lead: var(--lead-workspace-master);
    --lead-text: var(--lead-workspace-master-text);
    width: 100%; min-width: 0; min-height: 28px; margin: 0; padding: 0 6px 0 var(--slot, 8px);
    display: grid; grid-template-columns: minmax(0, 1fr); align-content: center; gap: 1px;
    color: var(--text); text-align: left;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    position: relative;
  }
  .os-lead-card.ws-lead:hover { background: color-mix(in srgb, var(--lead) 10%, transparent); }
  .os-lead-card.ws-lead.master {
    --lead: var(--lead-master);
    --lead-text: var(--lead-master-text);
    padding: 4px 4px 3px var(--slot, 8px);
    background: color-mix(in srgb, var(--lead) 12%, var(--surface));
  }
  .os-lead-card.ws-lead.master:hover { background: color-mix(in srgb, var(--lead) 18%, var(--surface)); }
  .os-lead-card.ws-lead.selected { background: color-mix(in srgb, var(--primary) 14%, transparent); }
  .os-lead-card.ws-lead.master.selected { background: color-mix(in srgb, var(--primary) 14%, color-mix(in srgb, var(--lead) 12%, var(--surface))); }
  .os-lead-card.ws-lead.needs:not(.selected) { box-shadow: inset 3px 0 0 var(--warn); }
  .os-lead-top { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .os-lead-main { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 5px; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .os-lead-main:focus-visible { outline: 1px solid var(--primary); outline-offset: 1px; }
  .os-lead-avatar-wrap { position: relative; flex: none; display: inline-flex; width: 18px; height: 18px; }
  .os-lead-avatar {
    width: 100%; height: 100%; border-radius: 50%;
    display: grid; place-items: center;
    color: var(--lead-text); background: color-mix(in srgb, var(--lead) 24%, var(--surface));
    font-size: .82em; line-height: 1;
  }
  .os-lead-card.master .os-lead-avatar {
    background: color-mix(in srgb, var(--lead) 28%, var(--surface));
    border: 1px solid color-mix(in srgb, var(--lead) 55%, transparent);
    font-size: .92em;
  }
  /* The lead's state mark is a small badge on its avatar's corner, so the avatar stays at the band's left edge. */
  .os-lead-card .os-lead-mark {
    position: absolute; right: -4px; bottom: -3px; width: auto; height: auto;
    padding: 1px; border-radius: 50%; background: var(--surface);
  }
  /* A lead with no conversation still reads as the band that opens it; the line beside the name says it is empty. */
  .os-lead-heading { flex: 1; min-width: 0; display: flex; align-items: center; overflow: hidden; }
  .os-lead-name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .96em; font-weight: 600; line-height: 1.25; color: var(--lead-text); }
  .os-lead-side { flex: none; display: inline-flex; align-items: center; gap: 4px; margin-left: auto; }
  /* The spend shows while the card is pointed at or focused, as on a workspace row. */
  .os-lead-card .os-lead-cost { display: none; flex: none; }
  .os-lead-card:hover .os-lead-cost, .os-lead-card:focus-within .os-lead-cost { display: inline; }
  .os-lead-meta { min-width: 0; padding-left: 23px; }
  /* Empty is not a disabled look for a lead: the band opens the (new) conversation; its title and accessible name say it is empty. */
  .os-lead-card.empty :global(.ws-lead-name) { opacity: 1; }
  /* Unread: the same loud accent fill, wide bar and bright bold name as an unread session row in the rail. */
  .os-lead-card.ws-lead.unread:not(.selected) { box-shadow: inset 5px 0 0 var(--accent); background: color-mix(in srgb, var(--accent) 22%, var(--surface)); animation: os-lead-unread-in 1.6s ease-out 1; }
  .os-lead-card.ws-lead.unread :global(.ws-lead-name) { color: var(--text-unread); font-weight: 700; opacity: 1; }
  .os-lead-new { flex: none; padding: 0 5px; background: var(--accent); color: var(--on-primary); font-family: var(--sans); font-size: .7em; font-weight: 700; line-height: 1.6; }
  @keyframes os-lead-unread-in {
    0% { background: color-mix(in srgb, var(--accent) 60%, transparent); }
    100% { background: color-mix(in srgb, var(--accent) 22%, transparent); }
  }
  @media (prefers-reduced-motion: reduce) { .os-lead-card.ws-lead.unread { animation: none !important; } }
  /* The new tag and the ⋯ menu share one slot (no extra height). The menu replaces the tag when the card is hovered,
     focused or has its menu open, and is always in the tab order. */
  .os-lead-right { flex: none; display: grid; grid-template-columns: auto; align-items: center; justify-items: end; height: 18px; }
  .os-lead-right > .os-lead-new { grid-area: 1 / 1; }
  .os-lead-right > .os-lead-menu { grid-area: 1 / 1; display: flex; justify-content: flex-end; opacity: 0; pointer-events: none; }
  .os-lead-card:hover .os-lead-menu, .os-lead-card:focus-within .os-lead-menu, .os-lead-card:has(:global(.ws-menu)) .os-lead-menu, .os-lead-card:has(:global(.hz-sess-more[aria-expanded='true'])) .os-lead-menu { opacity: 1; pointer-events: auto; }
  .os-lead-card:hover .os-lead-right > :not(.os-lead-menu), .os-lead-card:focus-within .os-lead-right > :not(.os-lead-menu), .os-lead-card:has(:global(.ws-menu)) .os-lead-right > :not(.os-lead-menu), .os-lead-card:has(:global(.hz-sess-more[aria-expanded='true'])) .os-lead-right > :not(.os-lead-menu) { visibility: hidden; }
  .os-lead-menu :global(.hz-sess-more) { opacity: 1; width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center; }
  .os-lead-card:has(:global(.ws-menu)) { position: relative; z-index: 25; }

  /* The Workspace Master's launched sessions: plain rows on its thread, a thin line in its hue that starts under the
     badge and gives each row a short elbow. Faint at rest, full while the workspace is pointed at. */
  .ws-launched.lead-workspace-master { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; margin: 0; padding: 0; --launched-line: var(--lead-workspace-master); }
  .ws-launched.lead-workspace-master .ws-launched-row { min-height: 28px; padding: 0 6px 0 var(--slot, 8px); border: 0; }
  .ws-launched.lead-workspace-master .ws-launched-row:hover { background: color-mix(in srgb, var(--text-bright) 5%, transparent); }
  .ws-launched.lead-workspace-master .ws-launched-row.selected { background: color-mix(in srgb, var(--primary) 12%, transparent); }
  .ws-launched.lead-workspace-master .ws-launched-row.needs:not(.selected) { box-shadow: inset 2px 0 0 var(--warn); }
  .ws-launched.lead-workspace-master .ws-launched-row.checked { background: color-mix(in srgb, var(--primary) 10%, transparent); }
  .ws-launched.lead-workspace-master .ws-launched-row::before { left: calc(var(--slot, 8px) + 8px); top: 0; bottom: 0; width: 1px; opacity: .5; transition: opacity .12s; pointer-events: none; }
  .ws-launched.lead-workspace-master .ws-launched-row::after { left: calc(var(--slot, 8px) + 9px); top: 50%; width: 8px; height: 1px; opacity: .5; transition: opacity .12s; pointer-events: none; }
  .ws-launched.lead-workspace-master .ws-launched-row:first-child::before { top: -5px; }
  .ws-launched.lead-workspace-master .ws-launched-row:last-child::before { bottom: calc(50% - 1px); }
  :global(.hz-scope-node:hover) .ws-launched.lead-workspace-master .ws-launched-row::before,
  :global(.hz-scope-node:hover) .ws-launched.lead-workspace-master .ws-launched-row::after { opacity: 1; }
  /* Something sits in the slot (an icon, an emoji, the checkbox): the line stops short of it on both sides. */
  .ws-launched.lead-workspace-master .ws-launched-row:is(.bead, .selecting, .pickable:hover)::after { content: none; }
  .ws-launched.lead-workspace-master .ws-launched-row:is(.bead, .selecting, .pickable:hover)::before { background: linear-gradient(to bottom, var(--launched-line) 0 5px, transparent 5px calc(100% - 5px), var(--launched-line) calc(100% - 5px)); }
  .ws-launched.lead-workspace-master .ws-launched-row:is(.bead, .selecting, .pickable:hover):first-child::before { background: linear-gradient(to bottom, var(--launched-line) 0 10px, transparent 10px calc(100% - 5px), var(--launched-line) calc(100% - 5px)); }
  .ws-launched.lead-workspace-master .ws-launched-row:is(.bead, .selecting, .pickable:hover):last-child::before { bottom: auto; height: 5px; background: var(--launched-line); }
  .ws-launched.lead-workspace-master .ws-launched-row:is(.bead, .selecting, .pickable:hover):first-child:last-child::before { height: 10px; }
  @media (prefers-reduced-motion: reduce) { .ws-launched.lead-workspace-master .ws-launched-row::before, .ws-launched.lead-workspace-master .ws-launched-row::after { transition: none; } }
  .ws-launched-row :global(.hz-sess-menu) { flex: none; display: flex; align-items: center; align-self: stretch; margin-right: -4px; }
  .ws-launched-row:hover :global(.hz-sess-more), .ws-launched-row:focus-within :global(.hz-sess-more), .ws-launched-row :global(.hz-sess-more[aria-expanded='true']) { width: 22px; opacity: 1; }
  /* The open control spans the session's label; the tick and menu are separate controls. */
  .ws-launched-open { flex: 1 1 auto; min-width: 0; display: flex; align-self: stretch; align-items: center; gap: 5px; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .ws-launched-open:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  /* The rail's leading slot, 18px like the badge above it; it is empty under the tick on hover and in selecting mode. */
  .hz-sess-mark { flex: none; display: flex; align-items: center; justify-content: center; width: 18px; height: 18px; font-size: .92em; }
  .ws-launched-state { flex: none; display: inline-flex; align-items: center; margin-right: 3px; }
  .ws-launched-subject { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: .92em; }
  .ws-launched-glyph { display: inline-flex; color: var(--stage, var(--stage-custom)); }
  .ws-launched-row.selecting .hz-sess-mark { visibility: hidden; }
  /* The selection tick takes the hover pick's slot (.ws-launched-pick), so the title does not move. */
  .ws-launched-row > .ws-launched-tick { position: absolute; left: calc(var(--slot, 8px) + 3px); top: 0; bottom: 0; display: flex; align-items: center; justify-content: center; width: 12px; pointer-events: none; }
  .ws-launched.lead-workspace-master .ws-launched-row > .ws-launched-pick { left: calc(var(--slot, 8px) + 3px); top: 0; bottom: 0; height: auto; }
  /* In the rail a launched stage is a boxless caps name in the stage's own ink, the official OpenSpec stages bolder. */
  .ws-launched-row .ws-launched-stage { min-width: 0; padding: 0; border: 0; background: transparent; color: var(--stage, var(--stage-custom)); font-family: var(--sans); font-size: .78em; font-weight: 600; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ws-launched-row .ws-launched-stage.hz-stage-official { font-weight: 800; }
  .ws-launched-age { flex: 0 0 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: .92em; }
  .ws-launched-stage.superseded, .ws-launched-age.superseded { text-decoration: line-through; opacity: .55; }

  /* A narrow rail gives the role's name the room first. */
  @container (max-width: 230px) {
    .os-lead-card.ws-lead .os-lead-top { gap: 2px; }
    .os-lead-card.ws-lead .os-lead-name { font-size: .84em; }
    .os-lead-card.ws-lead .os-lead-cost { font-size: .74em; }
  }
</style>
