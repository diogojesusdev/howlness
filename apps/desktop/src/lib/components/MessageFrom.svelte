<script lang="ts">
/**
 * The label on a message the user did not type: who sent it. A message another
 * session wrote names that session and opens it (in its own repo or folder);
 * an app report names the session it is about. The sender is structured in
 * the protocol (`MessageSender`), never parsed from the text.
 */
import type { MessageOrigin, MessageSender } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';

let { from, sender }: { from?: MessageOrigin; sender?: MessageSender } = $props();

const live = $derived(sender ? store.session(sender.sessionId) : null);
const title = $derived(live?.title ?? sender?.title ?? '');
const emoji = $derived(live?.emoji ?? sender?.emoji ?? '');
const prefix = $derived(from === 'app' ? 'howlness · about' : from === 'orchestrator' ? 'from orchestrator' : 'from session');

function open(): void {
  if (!sender) return;
  if (!live) {
    store.toast('error', 'That session no longer exists.');
    return;
  }
  store.tab = 'workspace';
  void store.openSession(live.scopeId, live.id);
}
</script>

{#if sender}
  <span class="ws-msg-label ws-msg-sender">
    <Icon name={from === 'app' ? 'bot' : 'workflow'} size={11} />{prefix}
    <button type="button" class="ws-msg-sender-link" title={live ? `Open “${title}”` : 'That session no longer exists'} onclick={open} disabled={!live}>
      {#if emoji}<span aria-hidden="true">{emoji}</span>{/if}{title}<Icon name="arrow-up-right" size={11} />
    </button>
  </span>
{:else if from}
  <span class="ws-msg-label">{from === 'orchestrator' ? 'from orchestrator' : from === 'app' ? 'from howlness' : from === 'session' ? 'from another session' : from}</span>
{/if}
