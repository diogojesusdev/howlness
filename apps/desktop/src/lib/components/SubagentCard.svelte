<script lang="ts">
/**
 * A sub-agent in its launcher's thread: one compact card per `task` call, the way a tool call folds into its summary.
 * It stays a single block while it runs and after it ends — the fork glyph (or the spinner while it works), the state
 * as a tone-coded tag, how long it ran, the task on two muted lines and its answer as a quote — and never fills the
 * thread with a raw sub-agent transcript, which stays in the sub-agent's own session (`Open`).
 */
import type { TimelineItem } from '@howlness/protocol';
import { fmtDuration } from '../format';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/** The timeline row the engine writes for a sub-agent (`subagent.start` / `subagent.end`). */
export type SubagentItem = Extract<TimelineItem, { kind: 'subagent' }>;

let { item }: { item: SubagentItem } = $props();

const running = $derived(item.state === 'running');
/** The sub-agent's own session, when the app still has it: where `Open` goes, and where its elapsed time comes from. */
const child = $derived(store.app?.sessions.find((session) => session.id === item.childId) ?? null);
/** Ticks while it runs (once a second, not every frame: the card sits in a thread that re-renders on each token). */
let now = $state(Date.now());
$effect(() => {
  if (!running) return;
  now = Date.now();
  const timer = setInterval(() => (now = Date.now()), 1000);
  return () => clearInterval(timer);
});
/** How long it has run, or ran: `subagent.end` rewrites the row with the end time, so a finished card reads the child. */
const elapsed = $derived.by(() => {
  const start = Date.parse(child?.createdAt ?? item.at);
  const end = running ? now : Date.parse(child?.lastTurnEndedAt ?? child?.updatedAt ?? item.at);
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? end - start : 0;
});

const badge = $derived(
  item.state === 'done' ? { text: 'done', tone: 'ok', title: 'The sub-agent finished: its report is in this thread and in its own session' }
    : item.state === 'error' ? { text: 'failed', tone: 'err', title: 'The sub-agent stopped or failed: its last message is in its own session' }
      : { text: 'running', tone: 'info', title: 'The sub-agent works on the task now' },
);
const reply = $derived(item.text ? (item.text.length > 800 ? `${item.text.slice(0, 799)}…` : item.text) : '');
</script>

<div class="ws-sa-card" class:running class:done={item.state === 'done'} class:failed={item.state === 'error'}>
  <div class="ws-sa-head">
    {#if running}<Spinner size={12} />{:else}<Icon name="git-fork" size={13} class="ws-sa-icon" />{/if}
    <span class="ws-sa-name" title={item.name}>{item.name}</span>
    <Chip variant="tag" class={`ws-sa-state ${badge.tone}`} title={badge.title}>{badge.text}</Chip>
    {#if elapsed > 0}<span class="ws-sa-elapsed" class:live={running} title={running ? 'Working for' : 'Took'}>{fmtDuration(elapsed)}</span>{/if}
    <span class="grow"></span>
    <Button size="sm" title="Open the sub-agent's own session" onclick={() => void store.selectSession(item.childId)}>
      <Icon name="arrow-up-right" size={12} />Open
    </Button>
  </div>
  <div class="ws-sa-task" title={item.task}>{item.task}</div>
  {#if reply}
    <blockquote class="ws-sa-reply" title="What the sub-agent reported back">{reply}</blockquote>
  {/if}
</div>
