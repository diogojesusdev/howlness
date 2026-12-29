<script lang="ts">
/**
 * One sub-agent in the chapter that started it (ADR-0068, ADR-0085): the question it works on, what it does now or what it
 * came back with, and when it worked. A click teleports to it in the side panel's Sub-agents tab, where its conversation,
 * its Stop and its reply box are; the line does not fold open here. What it needs from the user is still asked right
 * here, so a waiting sub-agent is never missed.
 */
import type { ChatPayload, TimelineItem } from '@howlness/protocol';
import { onDestroy } from 'svelte';
import { firstWords, pendingAsks, type LaneView } from '../agentLanes';
import { approvalText } from '../approvalText';
import { fmtDuration } from '../format';
import { stepPhrase } from '../stepText';
import { chatStore } from '../store.svelte';
import { laneKey } from '../subagentsPanel';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import SubagentNeeds from './SubagentNeeds.svelte';
import Term from './Term.svelte';

const store = chatStore();
let { lane, bar, now, root = '', flash = false }: {
  lane: LaneView;
  /** Where its bar sits in the time all of them took; null when there is only one. */
  bar: { left: number; width: number } | null;
  now: number;
  root?: string;
  /** A jump from the header just landed here. */
  flash?: boolean;
} = $props();

const childId = $derived(lane.row?.info.childId ?? '');
const child = $derived(lane.row?.child ?? null);
const elapsed = $derived((lane.endedAt ?? (lane.live ? now : lane.startedAt)) - lane.startedAt);

/** What it does this moment, from its own events. */
let doing = $state('');
let items = $state<TimelineItem[] | null>(null);
let timer: ReturnType<typeof setTimeout> | null = null;
let gone = false;
onDestroy(() => {
  gone = true;
  if (timer) clearTimeout(timer);
});

async function load(): Promise<void> {
  const wanted = childId;
  try {
    const chat = await store.api.get<ChatPayload>(`/api/sessions/${wanted}/chat`);
    if (gone || wanted !== childId) return;
    items = chat.items;
  } catch {
    // Its cards are not read; the way to its own session is there instead.
  }
}

$effect(() => {
  const wanted = childId;
  if (!wanted || !lane.live) return;
  return store.onEvent((event) => {
    if (event.sessionId !== wanted || event.type !== 'tool.start') return;
    doing = stepPhrase({ kind: 'tool', id: '', at: event.at, callId: event.callId, name: event.name, title: event.title, args: event.args }, child?.cwd ?? root);
  });
});

/** Its conversation is read only while it waits for the user: the side panel reads it for anything else. */
$effect(() => {
  const wanted = childId;
  if (!wanted || !lane.needs) return;
  void load();
  return store.onEvent((event) => {
    if (event.sessionId !== wanted || event.type === 'text.delta' || event.type === 'thinking.delta' || event.type === 'tool.update' || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void load();
    }, 500);
  });
});

const asks = $derived(lane.needs ? pendingAsks(items) : { approvals: [], questions: [] });
const report = $derived(firstWords(lane.report));
const line = $derived(lane.needs ? (asks.approvals[0] ? `Needs you: ${approvalText(asks.approvals[0], child?.cwd ?? root).phrase}` : asks.questions[0] ? 'Needs you: it has a question' : 'Needs you')
  : lane.live ? doing || 'Working' : report || (lane.row?.info.reason ?? (lane.word ? lane.row?.badge.title ?? '' : 'It reported nothing back')));

/** Teleports to it in the side panel: the panel opens, picks its tab and opens its thread. */
function teleport(): void {
  store.pendingSubagent = { key: laneKey(lane) };
}
</script>

<div class="hl-lane" class:flash id={childId ? `hl-sa-${childId}` : undefined} data-find-id={lane.id}>
  <button type="button" class="hl-lane-head" onclick={teleport} data-tip="Show it in the side panel">
    <span class="hl-lane-grid">
      <span class="hl-lane-name">{lane.name} <span class="hl-lane-tag"><Term term="sub-agent" text="Sub-agent" />{#if lane.word}{' '}<span class={lane.tone}>· {lane.word}</span>{/if}</span></span>
      <span class="hl-lane-line" class:needs={lane.needs}>{#if lane.live && !lane.needs}<Spinner size={11} />{/if}{line}</span>
    {#if bar}<span class="hl-lane-bar" data-tip="When it worked, next to the others"><i class:needs={lane.needs} style:left="{bar.left}%" style:width="{bar.width}%"></i></span>{/if}
    <span class="hl-lane-time">{elapsed >= 1000 ? fmtDuration(elapsed) : ''}<Icon name="panel-right-open" size={13} /></span>
    </span>
  </button>
  {#if lane.needs && childId}
    <SubagentNeeds {childId} approvals={asks.approvals} questions={asks.questions} {root} {child} reload={load} />
  {/if}
</div>

<style>
  .hl-lane { position: relative; min-width: 0; padding-left: 26px; }
  /* One line that splits off the chapter and reaches each sub-agent; the last one ends it. */
  .hl-lane::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 2px; background: color-mix(in srgb, var(--subagent) 42%, transparent); }
  .hl-lane:last-child::before { bottom: auto; height: 15px; }
  .hl-lane::after { content: ""; position: absolute; left: 0; top: 15px; width: 17px; height: 2px; background: color-mix(in srgb, var(--subagent) 42%, transparent); }
  .hl-lane.flash { box-shadow: 0 0 0 1px var(--primary); }
  .hl-lane-head {
    display: block; container: lane / inline-size; width: 100%; padding: 4px 0 5px; border: 0; background: none; color: var(--text);
    font: var(--chat-agent-size)/1.45 var(--chat); text-align: left; cursor: pointer;
  }
  .hl-lane-grid { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 0 14px; align-items: start; }
  .hl-lane-head:hover .hl-lane-name { color: var(--text-bright); }
  .hl-lane-head:hover .hl-lane-time { color: var(--accent); }
  .hl-lane-head:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
  .hl-lane-name { grid-column: 1; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
  .hl-lane-tag { margin-left: 5px; color: var(--subagent-text); font: var(--type-hint) var(--sans); white-space: nowrap; }
  .hl-lane-tag .warn { color: var(--warn); }
  .hl-lane-tag .err { color: var(--error); }
  .hl-lane-line { grid-area: 2 / 1; min-width: 0; color: var(--muted); overflow-wrap: anywhere; }
  .hl-lane-line.needs { color: var(--warn); }
  .hl-lane-line :global(.ws-spinner) { margin-right: 6px; vertical-align: -1px; }
  .hl-lane-bar { position: relative; grid-area: 1 / 2; width: 104px; height: 6px; margin-top: 8px; background: var(--fill); }
  .hl-lane-bar i { position: absolute; top: 0; bottom: 0; background: var(--subagent); }
  .hl-lane-bar i.needs { background: var(--warn); }
  .hl-lane-time { grid-area: 1 / 3; display: inline-flex; justify-content: flex-end; align-items: center; gap: 4px; min-width: 68px; height: 22px; color: var(--muted); font: var(--type-hint) var(--sans); white-space: nowrap; font-variant-numeric: tabular-nums; }
  /* In a narrow pane the words need the width more than the bar does. */
  @container lane (max-width: 480px) {
    .hl-lane-bar { display: none; }
    .hl-lane-line { grid-column: 1 / -1; }
    .hl-lane-time { min-width: 0; }
  }
</style>
