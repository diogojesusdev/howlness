<script lang="ts">
/** What people said on GitHub: comments on lines (a click shows them in the code), then on the pull request as a whole. */
import type { ReviewThread } from '@howlness/protocol';
import { fmtTime } from '../../format';
import { markdownPreview } from '../../markdownText';
import { desk } from '../../review/desk.svelte';
import { openExternal } from '../../shell';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Input from '../../ui/Input.svelte';
import Icon from '../Icon.svelte';
import Markdown from '../Markdown.svelte';
import Spinner from '../Spinner.svelte';
import ThreadCard from './ThreadCard.svelte';

let filter = $state('');
const words = $derived(filter.trim().toLowerCase());
const threads = $derived((desk.threads ?? []).filter((thread) => !words || `${thread.path} ${[thread, ...thread.replies].map((post) => `${desk.person(post.author, post.authorName)} ${post.body}`).join(' ')}`.toLowerCase().includes(words)));
const general = $derived((desk.pr?.comments ?? []).filter((item) => item.body.trim() && (!words || `${desk.person(item.author)} ${item.body}`.toLowerCase().includes(words))));
const own = $derived(store.drafts.filter((draft) => !draft.findingId && !draft.inReplyTo));
const mine = $derived((desk.threads ?? []).filter((thread) => thread.mine));
const submissions = $derived([...(desk.review?.submissions ?? [])].sort((a, b) => b.at.localeCompare(a.at)));
const EVENTS = { COMMENT: 'You commented', APPROVE: 'You approved', REQUEST_CHANGES: 'You requested changes' } as const;
const inDiff = (thread: ReviewThread) => !!desk.files?.some((file) => file.path === thread.path);
const words2 = { addressed: 'Addressed', partial: 'Partly addressed', 'not-addressed': 'Not addressed', unclear: 'Unclear' } as const;
</script>

<div class="rv-list">
  {#if (desk.threads?.length ?? 0) + general.length > 6 || filter}<div class="rv-run"><Input type="search" bind:value={filter} placeholder="Filter by person, file or text" aria-label="Filter comments" /></div>{/if}
  {#if own.length}
    <h3 class="rv-label">Yours, not submitted</h3>
    {#each own as draft (draft.id)}
      <button type="button" class="rv-find" onclick={() => desk.goTo(`d:${draft.id}`, draft.path)}><Icon name="pencil" size={13} /><span class="rv-find-text"><span class="rv-find-title">{markdownPreview(draft.body)}</span><span class="rv-quiet rv-cut">{draft.path.split('/').pop()}:{draft.line}</span></span></button>
    {/each}
  {/if}
  {#if desk.threadsError}<p class="rv-note err" role="alert">Could not read the comments: {desk.threadsError}</p>{/if}
  {#if !desk.threads && !desk.threadsError}<div class="rv-blank"><Spinner size={16} /></div>{/if}
  {#if threads.length}
    <h3 class="rv-label"><span>On the code</span><span class="grow"></span>
      {#if desk.checking}<span class="rv-quiet"><Spinner size={10} /> Checking…</span>
      {:else if mine.length}<Button size="sm" quiet busy={!!desk.busy.check} title="AI reads the current code and marks each of your comments as addressed or not" onclick={() => void desk.checkAddressed(mine)}>Check what was addressed</Button>{/if}</h3>
    {#each threads as thread (thread.id)}
      {#if inDiff(thread)}
        <button type="button" class="rv-find" class:on={desk.current === `t:${thread.id}`} data-thread-row={thread.id} onclick={() => desk.goTo(`t:${thread.id}`, thread.path)}>
          <Icon name="message-square" size={13} />
          <span class="rv-find-text"><span class="rv-find-title">{markdownPreview(thread.body)}</span>
            <span class="rv-quiet rv-cut">{desk.person(thread.author, thread.authorName)} · {thread.path.split('/').pop()}{thread.line ? `:${thread.line}` : ''}{thread.replies.length ? ` · ${thread.replies.length} ${thread.replies.length === 1 ? 'reply' : 'replies'}` : ''}{thread.addressed ? ` · ${words2[thread.addressed.status]}` : thread.outdated ? ' · outdated' : ''}</span></span>
        </button>
      {:else}<div class="rv-slot"><p class="rv-note">{thread.path}</p><ThreadCard {thread} /></div>{/if}
    {/each}
  {/if}
  {#if general.length}
    <h3 class="rv-label">On the pull request</h3>
    {#each general as item, index (index)}
      <div class="rv-said"><div class="rv-post-head"><strong>{desk.person(item.author)}</strong><span class="rv-quiet">{fmtTime(item.createdAt)}</span><span class="grow"></span>{#if item.url}<IconButton bare size="sm" icon="github" label="Open this comment on GitHub" onclick={() => openExternal(item.url)} />{/if}</div><Markdown text={item.body} github /></div>
    {/each}
  {/if}
  {#if submissions.length}
    <h3 class="rv-label">Your reviews</h3>
    {#each submissions as item (item.id)}
      <button type="button" class="rv-find" disabled={!item.url} data-tip="Open on GitHub" onclick={() => item.url && openExternal(item.url)}><Icon name={item.event === 'APPROVE' ? 'circle-check' : 'send'} size={13} />
        <span class="rv-find-text"><span class="rv-find-title">{EVENTS[item.event]}{item.body ? `: ${markdownPreview(item.body)}` : ''}</span><span class="rv-quiet rv-cut">{fmtTime(item.at)}{item.count ? ` · ${item.count} comment${item.count === 1 ? '' : 's'}` : ''}</span></span></button>
    {/each}
  {/if}
  {#if desk.threads && !desk.threads.length && !general.length && !own.length && !submissions.length}<div class="rv-blank"><p>Nobody commented yet. Click a line number to write the first comment.</p></div>{/if}
</div>
