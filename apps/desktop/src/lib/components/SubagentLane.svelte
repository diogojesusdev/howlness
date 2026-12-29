<script lang="ts">
/**
 * One sub-agent in the chapter that started it (ADR-0068): the question it works on, what it does now or what it came
 * back with, and when it worked. Opened, it shows its own chapters. What it needs from the user is asked right here.
 */
import type { ApprovalDecision, ChatPayload, Question, QuestionAnswer, TimelineItem } from '@howlness/protocol';
import { onDestroy } from 'svelte';
import { firstWords, type LaneView } from '../agentLanes';
import { toChapters } from '../chapters';
import { runFolds } from '../foldState.svelte';
import { fmtDuration } from '../format';
import { groupTimeline } from '../processGroups';
import { stepPhrase } from '../stepText';
import { chatStore } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Loading from '../ui/Loading.svelte';
import ApprovalCard from './ApprovalCard.svelte';
import { approvalText } from '../approvalText';
import AskCard from './AskCard.svelte';
import ChapterView from './Chapter.svelte';
import DecisionNote from './DecisionNote.svelte';
import HookRow from './HookRow.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import SessionTalk from './SessionTalk.svelte';
import Spinner from './Spinner.svelte';
import Term from './Term.svelte';
import Thinking from './Thinking.svelte';
import ToolCard from './ToolCard.svelte';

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
const foldId = $derived(`lane:${lane.id}`);
const open = $derived(runFolds.isOpen(foldId, false));
const elapsed = $derived((lane.endedAt ?? (lane.live ? now : lane.startedAt)) - lane.startedAt);

/** What it does this moment, from its own events. */
let doing = $state('');
let items = $state<TimelineItem[] | null>(null);
let failed = $state(false);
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
    failed = false;
  } catch {
    if (!gone && wanted === childId) failed = items === null;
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

/** Its conversation is read only when it is needed: opened, or waiting for the user. */
const wantsChat = $derived(!!childId && (open || lane.needs));
$effect(() => {
  const wanted = childId;
  if (!wantsChat) return;
  void load();
  return store.onEvent((event) => {
    if (event.sessionId !== wanted || event.type === 'text.delta' || event.type === 'thinking.delta' || event.type === 'tool.update' || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void load();
    }, 500);
  });
});

/** Its own log: everything after the task it was given, which stands above it. */
const inside = $derived.by(() => {
  if (!open || !items) return [];
  const from = items.findIndex((item) => item.kind === 'user');
  return toChapters(groupTimeline(items.slice(from + 1), lane.live && !lane.needs, true), child?.cwd ?? root);
});
const approvals = $derived((lane.needs && items ? items : []).flatMap((item) => (item.kind === 'approval' && !item.approval.decision ? [item.approval] : [])));
const questions = $derived.by((): Question[] => {
  const waiting = (lane.needs && items ? items : []).flatMap((item) => (item.kind === 'question' && !item.question.answeredAt && !item.question.dismissedAt ? [item.question] : []));
  const batch = waiting[0]?.batchId;
  return batch ? waiting.filter((question) => question.batchId === batch).sort((a, b) => (a.batchIndex ?? 1) - (b.batchIndex ?? 1)) : waiting.slice(0, 1);
});

const report = $derived(firstWords(lane.report));
const line = $derived(lane.needs ? (approvals[0] ? `Needs you: ${approvalText(approvals[0], child?.cwd ?? root).phrase}` : questions[0] ? 'Needs you: it has a question' : 'Needs you')
  : lane.live ? doing || 'Working' : report || (lane.row?.info.reason ?? (lane.word ? lane.row?.badge.title ?? '' : 'It reported nothing back')));

const post = (path: string, body: unknown) => store.api.post(`/api/sessions/${childId}/${path}`, body);
async function decide(approvalId: string, decision: ApprovalDecision): Promise<void> {
  await post('approval', { approvalId, decision });
  await load();
}
async function answer(answers: QuestionAnswer[], submit: boolean): Promise<void> {
  await post('questions/answers', { answers, submit });
  if (submit) await load();
}
function openSession(): void {
  if (child) void store.openSessionFromCard(child.scopeId, child.id);
}
</script>

{#snippet row(item: TimelineItem)}
  {#if item.kind === 'tool'}<ToolCard {item} root={child?.cwd ?? root} />
  {:else if item.kind === 'thinking'}<Thinking id={item.id} text={item.text} />
  {:else if item.kind === 'assistant'}<Markdown text={item.text} history agentLinks />
  {:else if item.kind === 'hook'}<HookRow {item} nested />
  {:else if item.kind === 'error'}<div class="hl-lane-error">{item.text}</div>
  {:else if item.kind === 'approval' && item.approval.decision}<ApprovalCard approval={item.approval} root={child?.cwd ?? root} onDecide={() => undefined} />
  {:else if item.kind === 'question' && item.question.answeredAt}<div class="hl-lane-asked">Asked: {item.question.question}{#if item.question.answer}<br />Answer: {item.question.answer}{/if}</div>{/if}
{/snippet}

<div class="hl-lane" class:flash class:open id={childId ? `hl-sa-${childId}` : undefined} data-find-id={lane.id}>
  <button type="button" class="hl-lane-head" aria-expanded={open} onclick={() => runFolds.set(foldId, !open)}>
    <span class="hl-lane-grid">
      <span class="hl-lane-name">{lane.name} <span class="hl-lane-tag"><Term term="sub-agent" text="Sub-agent" />{#if lane.word}{' '}<span class={lane.tone}>· {lane.word}</span>{/if}</span></span>
      <span class="hl-lane-line" class:needs={lane.needs}>{#if lane.live && !lane.needs}<Spinner size={11} />{/if}{line}</span>
    {#if bar}<span class="hl-lane-bar" data-tip="When it worked, next to the others"><i class:needs={lane.needs} style:left="{bar.left}%" style:width="{bar.width}%"></i></span>{/if}
    <span class="hl-lane-time">{elapsed >= 1000 ? fmtDuration(elapsed) : ''}<Icon name={open ? 'chevron-down' : 'chevron-right'} size={13} /></span>
    </span>
  </button>
  {#if lane.needs}
    {#each approvals as approval (approval.id)}<ApprovalCard {approval} root={child?.cwd ?? root} onDecide={(decision) => decide(approval.id, decision)} onExplain={async (why) => { await post('message', { text: why, attachments: [], quotes: [] }); }} />{/each}
    {#if questions.length}
      {#key questions[0]!.id}
        <AskCard inline sessionId={childId} {questions} onSave={(answers) => answer(answers, false)} onSubmit={(answers) => answer(answers, true)}
          onDecide={() => answer(questions.map((question) => ({ questionId: question.id, answer: 'You decide: pick the most sensible option and continue.' })), true)}
          onDismiss={async () => { await post('abort', {}); }} />
      {/key}
    {:else if !approvals.length && child}<Button size="sm" variant="primary" onclick={openSession}>Answer in its session</Button>{/if}
  {/if}
  {#if open}
    <div class="hl-lane-in">
      <details class="hl-lane-task"><summary>What it was asked</summary><Markdown text={lane.task} history agentLinks /></details>
      {#if childId && !failed}
        {#if items === null}<Loading what="its log" />{/if}
        {#each inside as entry (entry.kind === 'item' ? entry.item.id : `${entry.kind}:${entry.id}`)}
          {#if entry.kind === 'chapter'}
            {@const id = `${lane.id}/${entry.id}`}
            <ChapterView nested chapter={entry} open={runFolds.isOpen(id, false)} root={child?.cwd ?? root} {row}
              onToggle={() => runFolds.set(id, !runFolds.isOpen(id, false))} onStep={() => runFolds.set(id, true)} />
          {:else if entry.kind === 'decision'}<DecisionNote decision={entry.decision} />
          {:else if entry.kind === 'talk'}<SessionTalk nested talk={entry} {row} />
          {:else}{@render row(entry.item)}{/if}
        {/each}
      {:else if lane.report}<Markdown text={lane.report} history agentLinks />
      {:else if !lane.live}<div class="hl-lane-asked">Its log is no longer kept.</div>{/if}
      {#if child}<button type="button" class="hl-lane-go" onclick={openSession}>Open the sub-agent’s own session<Icon name="arrow-up-right" size={12} /></button>{/if}
    </div>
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
  .hl-lane-head:focus-visible, .hl-lane-go:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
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
  .hl-lane-in { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 0 0 8px; color: var(--muted); font: var(--type-control)/1.5 var(--sans); }
  .hl-lane-in :global(.hl-prose) { font-size: var(--type-control); }
  .hl-lane-task > summary { width: fit-content; color: var(--muted); font: var(--type-hint)/1.8 var(--sans); cursor: pointer; }
  .hl-lane-task > summary:hover { color: var(--text); }
  .hl-lane-task[open] { padding-bottom: 4px; }
  .hl-lane-error { color: var(--error); overflow-wrap: anywhere; }
  .hl-lane-asked { overflow-wrap: anywhere; }
  .hl-lane-go { display: inline-flex; align-items: center; gap: 4px; width: fit-content; padding: 0; border: 0; background: none; color: var(--muted); font: var(--type-hint)/1.8 var(--sans); cursor: pointer; }
  .hl-lane-go:hover { color: var(--accent); }
</style>
