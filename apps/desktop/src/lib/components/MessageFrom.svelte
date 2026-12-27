<script lang="ts">
/**
 * The label on a message the user did not type: who sent it. A message another
 * session wrote names that session and opens it (in its own repo or folder);
 * an app report names the session it is about. The sender is structured in
 * the protocol (`MessageSender`), never parsed from the text.
 */
import type { MessageOrigin, MessageSender } from '@howlness/protocol';
import { chatStore } from '../store.svelte';
const store = chatStore();
import Icon from './Icon.svelte';

let { from, sender, group }: { from?: MessageOrigin; sender?: MessageSender; group?: { count: number; senders: MessageSender[] } } = $props();

const live = $derived(sender ? store.session(sender.sessionId) : null);
const title = $derived(live?.title ?? sender?.title ?? '');
const emoji = $derived(live?.emoji ?? sender?.emoji ?? '');
const prefix = $derived(from === 'app' ? 'howlness · about' : from === 'workspace-master' ? 'from Workspace Master' : 'from session');
/** The notification head names every session it heard from; the sender of a single message is the first one. */
const heard = $derived((group?.senders ?? (sender ? [sender] : [])).map((entry) => {
  // A background command of this session: its name, which opens its output in the side panel.
  if (entry.commandId) return { id: entry.commandId, command: true, title: entry.title, emoji: '', alive: store.background.some((item) => item.id === entry.commandId) };
  const known = store.session(entry.sessionId);
  return { id: entry.sessionId, command: false, title: known?.title ?? entry.title, emoji: known?.emoji ?? entry.emoji ?? '', alive: !!known };
}));

function open(entry: { id: string; command: boolean }): void {
  if (entry.command) store.pendingWork = { key: `command:${entry.id}` };
  else openSession(entry.id);
}

function openSession(id: string): void {
  const known = store.session(id);
  if (!known) {
    store.toast('error', 'That session no longer exists.');
    return;
  }
  store.tab = 'workspace';
  void store.openSessionFromCard(known.scopeId, known.id);
}
</script>

{#if group && sender}
  <span class="ws-msg-label ws-msg-sender">
    <Icon name="bot" size={11} />Received {group.count} notification{group.count === 1 ? '' : 's'} from
    {#each heard as entry, index (entry.id)}
      {#if index > 0}<span>{index === heard.length - 1 ? ' and ' : ', '}</span>{/if}
      <button type="button" class="ws-msg-sender-link" title={entry.command ? (entry.alive ? `Show the output of “${entry.title}”` : 'Its output is no longer kept') : entry.alive ? `Open “${entry.title}”` : 'That session no longer exists'} onclick={() => open(entry)} disabled={!entry.alive}>
        {#if entry.emoji}<span aria-hidden="true">{entry.emoji}</span>{/if}{entry.title}<Icon name="arrow-up-right" size={11} />
      </button>
    {/each}
  </span>
{:else if sender}
  {@const who = heard[0]!}
  <span class="ws-msg-label ws-msg-sender">
    <Icon name={from === 'app' ? 'bot' : 'workflow'} size={11} />{prefix}
    <button type="button" class="ws-msg-sender-link" title={who.alive ? `Open “${who.title}”` : 'That session no longer exists'} onclick={() => openSession(who.id)} disabled={!who.alive}>
      {#if who.emoji}<span aria-hidden="true">{who.emoji}</span>{/if}{who.title}<Icon name="arrow-up-right" size={11} />
    </button>
  </span>
{:else if from === 'hook'}
  <span class="ws-msg-label ws-msg-sender"><Icon name="zap" size={11} />from an agentic hook</span>
{:else if from}
  <span class="ws-msg-label">{from === 'workspace-master' ? 'from Workspace Master' : from === 'app' ? 'from howlness' : from === 'session' ? 'from another session' : from}</span>
{/if}
