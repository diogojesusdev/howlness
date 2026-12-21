<script lang="ts">
/**
 * The conversation with the AI about this pull request, beside its code. It is the review's own session, the same one
 * the Workspace tab lists: it can be continued from either place. Before there is one, a question starts it.
 */
import { onDestroy, untrack } from 'svelte';
import { fmtTime } from '../../format';
import { resolveModel, resolveThinking } from '../../lastUsed';
import { desk } from '../../review/desk.svelte';
import { store } from '../../store.svelte';
import IconButton from '../../ui/IconButton.svelte';
import LineList from '../../ui/LineList.svelte';
import LineRow from '../../ui/LineRow.svelte';
import Select from '../../ui/Select.svelte';
import ChatView from '../ChatView.svelte';
import Icon from '../Icon.svelte';
import Spinner from '../Spinner.svelte';
import CommentBox from './CommentBox.svelte';

const session = $derived(desk.chatSession);
let question = $state('');

$effect(() => {
  const id = session?.id;
  const scopeId = session?.scopeId;
  if (id && scopeId) untrack(() => store.openReviewChat(scopeId, id));
});
onDestroy(() => store.closeReviewChat());

const STARTERS = ['Explain what this change does and why', 'Which files should I read first?', 'What could this break?'];

async function ask(text: string): Promise<void> {
  question = text;
  const settings = store.app?.settings;
  const model = resolveModel({ settings, backend: store.backend, catalog: store.models });
  if (await desk.startChat(text.trim(), { backend: store.backend, thinking: resolveThinking({ settings, backend: store.backend }), ...(model ? { model } : {}) })) question = '';
}
</script>

<div class="rv-chat">
  {#if session}
    {#if desk.sessions.length > 1}
      <div class="rv-run"><Select options={desk.sessions.map((item) => ({ value: item.id, label: item.title, hint: fmtTime(item.createdAt) }))} value={session.id} ariaLabel="Conversation" onchange={(id) => (desk.chatId = id)} /></div>
    {/if}
    {#if store.sessionId === session.id && store.activeSession}{#key session.id}<ChatView />{/key}{:else}<div class="rv-blank"><Spinner size={16} /></div>{/if}
  {:else}
    <div class="rv-ask">
      <p class="rv-note">Ask anything about this pull request. The AI can read its code, and never writes to GitHub.</p>
      {#each desk.pendingQuotes as quote (quote)}<blockquote class="rv-quote"><span>{quote}</span><IconButton bare size="sm" icon="x" label="Remove this quote" onclick={() => (desk.pendingQuotes = desk.pendingQuotes.filter((item) => item !== quote))} /></blockquote>{/each}
      <CommentBox previews={false} label="Ask about this pull request" placeholder="What does this change do?" submit="Ask" busy={!!desk.busy.chat} bind:value={question} onsubmit={() => void ask(question)} />
      {#if desk.busy.chat}<p class="rv-note" role="status"><Spinner size={11} /> Getting the pull request's code ready…</p>
      {:else if desk.failed.chat}<p class="rv-note err" role="alert">The conversation could not start: {desk.failed.chat}</p>{/if}
      {#if !desk.pendingQuotes.length}
        <LineList label="Things you can ask">
          {#each STARTERS as text (text)}<LineRow title={text} disabled={!!desk.busy.chat} onclick={() => void ask(text)}>{#snippet lead()}<Icon name="arrow-right" size={12} />{/snippet}</LineRow>{/each}
        </LineList>
      {/if}
    </div>
  {/if}
</div>
