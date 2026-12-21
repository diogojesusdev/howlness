<script lang="ts">
/** A conversation on GitHub about a line: who said what, a reply (with the review, or now), and whether it was addressed. */
import type { AddressedStatus, ReviewThread } from '@howlness/protocol';
import { fmtTime } from '../../format';
import { markdownPreview } from '../../markdownText';
import { desk } from '../../review/desk.svelte';
import { openExternal } from '../../shell';
import Button from '../../ui/Button.svelte';
import Chip from '../../ui/Chip.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Menu from '../../ui/Menu.svelte';
import MenuItem from '../../ui/MenuItem.svelte';
import Icon from '../Icon.svelte';
import Markdown from '../Markdown.svelte';
import CommentBox from './CommentBox.svelte';
import DraftCard from './DraftCard.svelte';

let { thread }: { thread: ReviewThread } = $props();

const STATUSES: Record<AddressedStatus, { label: string; tone: string }> = {
  addressed: { label: 'Addressed', tone: 'ok' },
  partial: { label: 'Partly addressed', tone: 'warn' },
  'not-addressed': { label: 'Not addressed', tone: 'err' },
  unclear: { label: 'Unclear', tone: 'warn' },
};

const key = $derived(`t:${thread.id}`);
const open = $derived(desk.local.open[key] ?? !thread.outdated);
const posts = $derived([{ ...thread }, ...thread.replies]);
const busy = $derived(!!desk.busy[key]);
let replying = $state(false);
let menu = $state(false);
const text = {
  get value() { return desk.local.replies[thread.id] ?? ''; },
  set value(next: string) { desk.local.replies[thread.id] = next; },
};

async function reply(now: boolean): Promise<void> {
  await desk.reply(thread, now);
  if (!text.value) replying = false;
}
function pick(action: () => void): void { menu = false; action(); }
function toggle(): void { desk.local.open[key] = !open; }
</script>

<svelte:window onclick={() => (menu = false)} />

<article class="rv-card is-thread" class:current={desk.current === key} data-card={key} data-thread={thread.id} aria-label={`Comment by ${desk.person(thread.author, thread.authorName)}`}>
  <div class="rv-card-head">
    <button type="button" class="rv-card-title" aria-expanded={open} onclick={toggle}>
      <Icon name="message-square" size={13} />
      <span class="rv-card-name">{desk.person(thread.author, thread.authorName)}</span>
      <span class="rv-quiet rv-cut">{open ? fmtTime(thread.createdAt) : markdownPreview(thread.body)}</span>
      {#if thread.replies.length && !open}<span class="rv-quiet">{thread.replies.length} {thread.replies.length === 1 ? 'reply' : 'replies'}</span>{/if}
    </button>
    {#if thread.addressed}<Chip tone={STATUSES[thread.addressed.status].tone} quiet title={thread.addressed.evidence || (thread.addressed.manual ? 'Marked by you' : '')}>{STATUSES[thread.addressed.status].label}</Chip>
    {:else if thread.outdated}<Chip quiet title="Later commits changed the code under this comment">Outdated</Chip>{/if}
    <IconButton bare size="sm" icon={open ? 'chevron-up' : 'chevron-down'} label={open ? 'Fold this conversation' : 'Unfold this conversation'} expanded={open} onclick={toggle} />
  </div>
  {#if open}
    <div class="rv-card-body">
      {#each posts as post, index (index)}
        {#if index > 0}<div class="rv-post-head"><strong>{desk.person(post.author, post.authorName)}</strong><span class="rv-quiet">{fmtTime(post.createdAt)}</span></div>{/if}
        <Markdown text={post.body} github />
      {/each}
      {#each desk.repliesTo(thread) as draft (draft.id)}<DraftCard {draft} reply />{/each}
      {#if replying}
        <CommentBox label="Reply" placeholder="Reply…" submit="Add to review" {busy} bind:value={text.value} onsubmit={() => void reply(false)} oncancel={() => (replying = false)}>
          {#snippet more()}<Button size="sm" quiet icon="send" disabled={!text.value.trim() || busy} title="Publishes this reply on GitHub now, as you" onclick={() => void reply(true)}>Post now</Button>{/snippet}
        </CommentBox>
      {:else}
        <div class="rv-actions">
          <Button size="sm" quiet icon="message-square" onclick={() => (replying = true)}>Reply</Button>
          <Button size="sm" quiet icon="messages" title="Quotes this conversation in the chat, for you to ask about" onclick={() => desk.askThread(thread)}>Ask AI</Button>
          <span class="rv-menu-wrap">
            <IconButton bare size="sm" icon="more" label="More for this conversation" expanded={menu} {busy} onclick={(event: MouseEvent) => { event.stopPropagation(); menu = !menu; }} />
            {#if menu}
              <Menu lift preferDown>
                <MenuItem disabled={!!desk.checking} onclick={() => pick(() => void desk.checkAddressed([thread]))}><Icon name="scan-search" size={13} />Let AI check if it was addressed</MenuItem>
                {#each Object.entries(STATUSES) as [status, info] (status)}
                  {#if thread.addressed?.status !== status}<MenuItem onclick={() => pick(() => void desk.mark(thread, status as AddressedStatus))}>Mark as {info.label.toLowerCase()}</MenuItem>{/if}
                {/each}
                {#if thread.addressed}<MenuItem onclick={() => pick(() => void desk.mark(thread, null))}>Clear the mark</MenuItem>{/if}
                {#if thread.url}<MenuItem onclick={() => pick(() => openExternal(thread.url!))}><Icon name="github" size={13} />Open on GitHub</MenuItem>{/if}
              </Menu>
            {/if}
          </span>
        </div>
      {/if}
    </div>
  {/if}
</article>
