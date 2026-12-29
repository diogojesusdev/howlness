<script lang="ts">
import type { ChatPayload, QueuedMessage, TimelineItem } from '@howlness/protocol';
import { onDestroy } from 'svelte';
import { pendingAsks } from '../agentLanes';
import { store } from '../store.svelte';
import type { SubagentRow } from '../subagentGroup';
import Button from '../ui/Button.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import Textarea from '../ui/Textarea.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';
import SubagentNeeds from './SubagentNeeds.svelte';
import ToolCard from './ToolCard.svelte';

/**
 * A sub-agent's conversation inside the side panel's Sub-agents tab (ADR-0085), so the user can follow it, write to it and
 * answer it while the main chat stays open. It reads the sub-agent's own thread and draws the plain parts of it: what it
 * was asked, what it does and says. What it waits on (an approval, a question) is answered right under it.
 */
let { agent, visible }: { agent: SubagentRow; visible: boolean } = $props();

const id = $derived(agent.info.childId);
/** A question or an approval: its session can still say `running` while a card is open. */
const waits = $derived(agent.live && agent.mark === 'needs');
const working = $derived(!waits && agent.child?.state === 'running');
let items = $state<TimelineItem[] | null>(null);
const asks = $derived(waits ? pendingAsks(items) : { approvals: [], questions: [] });
/** Sent, but not read by the sub-agent yet: it is not part of the conversation until then. */
let unread = $state<QueuedMessage[]>([]);
let failed = $state(false);
let text = $state('');
let sending = $state(false);
let box = $state<HTMLElement | null>(null);
let follow = $state(true);
let timer: ReturnType<typeof setTimeout> | null = null;
let gone = false;
onDestroy(() => {
  gone = true;
  if (timer) clearTimeout(timer);
});

type Shown = Extract<TimelineItem, { kind: 'user' | 'assistant' | 'tool' | 'error' }>;
const shown = $derived((items ?? []).filter((item): item is Shown =>
  item.kind === 'tool' || item.kind === 'error' || ((item.kind === 'user' || item.kind === 'assistant') && item.text.trim() !== '')));

async function load(): Promise<void> {
  const wanted = id;
  try {
    const data = await store.api.get<ChatPayload>(`/api/sessions/${wanted}/chat`);
    if (gone || wanted !== id) return;
    items = data.items;
    unread = data.queue;
    failed = false;
  } catch {
    if (!gone && wanted === id) failed = items === null;
  }
}

$effect(() => {
  const wanted = id;
  if (!visible) return;
  void load();
  // Its events reach this window anyway; the thread is read again at most once a second while they do.
  return store.onEvent((event) => {
    if (event.sessionId !== wanted || event.type === 'text.delta' || event.type === 'thinking.delta' || event.type === 'tool.update' || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void load();
    }, 700);
  });
});

$effect(() => {
  void shown.length;
  void unread.length;
  void asks.approvals.length;
  void asks.questions.length;
  if (box && follow) box.scrollTop = box.scrollHeight;
});

async function send(): Promise<void> {
  const message = text.trim();
  if (!message || sending) return;
  sending = true;
  try {
    // Into its running turn, as Enter does in the main chat; Copilot cannot take one there, so it waits for the turn's end.
    const mode = working && agent.child?.backend !== 'copilot' ? 'steer' : 'queue';
    await store.api.post(`/api/sessions/${id}/message`, { text: message, mode });
    text = '';
    follow = true;
    void load();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    sending = false;
  }
}

function onkeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  void send();
}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrolling region has to be reachable by keyboard) -->
<div class="st-thread" role="log" aria-label={`Conversation of ${agent.name}`} tabindex="0" bind:this={box}
  onscroll={() => { if (box) follow = box.scrollHeight - box.scrollTop - box.clientHeight < 24; }}>
  {#if failed}<EmptyState line>Its conversation could not be read. It may have been deleted.</EmptyState>
  {:else if items === null}<Loading what="the conversation" />
  {:else}
    {#each shown as item (item.id)}
      {#if item.kind === 'user'}<div class="st-user">{item.text}</div>
      {:else if item.kind === 'assistant'}<Markdown text={item.text} history agentLinks />
      {:else if item.kind === 'tool'}<ToolCard {item} />
      {:else}<div class="st-error">{item.text}</div>{/if}
    {/each}
    {#if working}<div class="st-working"><Spinner size={11} />Working…</div>{/if}
    {#each unread as message (message.id)}
      <div class="st-user unread" data-tip="The sub-agent reads it when its current step ends">{message.text}<span class="st-note">Not read yet</span></div>
    {/each}
    {#if waits}<SubagentNeeds childId={id} approvals={asks.approvals} questions={asks.questions} child={agent.child} reload={load} />{/if}
  {/if}
</div>
{#if !waits && agent.child}
  <div class="st-reply">
    <Textarea bind:value={text} autosize minRows={1} maxRows={6} rows={1} placeholder={`Message ${agent.name}`} aria-label={`Message ${agent.name}`} {onkeydown} />
    <Button size="sm" busy={sending} disabled={!text.trim()} onclick={() => void send()}>Send</Button>
  </div>
{/if}

<style>
  .st-thread { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
  .st-thread > :global(*) { flex: none; min-width: 0; }
  .st-user { padding: 7px 9px; background: var(--fill); color: var(--text); font: var(--type-hint) var(--sans); line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 180px; overflow-y: auto; }
  .st-user.unread { color: var(--muted); }
  .st-note { display: block; margin-top: 3px; font: var(--type-micro) var(--sans); color: var(--faint); }
  .st-error { color: var(--error); font: var(--type-hint) var(--sans); overflow-wrap: anywhere; }
  .st-working { display: flex; align-items: center; gap: 7px; color: var(--muted); font: var(--type-hint) var(--sans); }
  .st-reply { flex: none; display: flex; align-items: flex-end; gap: 8px; padding: 8px 10px; }
  .st-reply :global(textarea) { flex: 1; min-width: 0; }
</style>
