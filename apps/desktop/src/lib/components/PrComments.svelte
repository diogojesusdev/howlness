<script module lang="ts">
  import type { PrComments as PrCommentsData } from '@howlness/protocol';
  /** The last comments read per checkout, so coming back to the tab shows them at once while they refresh. */
  const seen = new Map<string, PrCommentsData>();
  const POLL_MS = 60_000;
</script>

<script lang="ts">
import { untrack } from 'svelte';
import Textarea from '../ui/Textarea.svelte';
import Chip from '../ui/Chip.svelte';
import Button from '../ui/Button.svelte';
/**
 * The review comments of a checkout's pull request, in the Source control tab
 * (MAI's PR comments card): open ones first, each with reply, resolve and a
 * GitHub link; pick some (or none = every open one) to triage them in a
 * read-only session, hand them to the session that owns the checkout, or put a
 * prompt in a composer to edit or discuss first. Nothing here posts to GitHub
 * unless the user sends a reply or resolves a thread.
 */
import type { PrCommentItem, PrComments, ScopeGitRepo, SessionSummary } from '@howlness/protocol';
import { api } from '../api';
import { openExternal } from '../shell';
import { discussPrompt, handoffPrompt, HANDLED_LABELS, sortComments, userLabel } from '../sourceControl';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import IconButton from '../ui/IconButton.svelte';
import Spinner from './Spinner.svelte';

let {
  scopeId,
  checkout,
  checkoutKey = null,
  openCount = $bindable(null),
  onOpenSession,
}: {
  scopeId: string;
  checkout: ScopeGitRepo;
  /** The checkout key for the routes when it is not the session id or the clone (`dir:<folder>`). */
  checkoutKey?: string | null;
  /** The number of open comments, once read (for a tab label). */
  openCount?: number | null;
  onOpenSession: (sessionId: string) => void;
} = $props();

let data = $state<PrComments | null>(null);
let loading = $state(false);
let error = $state<string | null>(null);
let picked = $state<string[]>([]);
let showHandled = $state(false);
let showResolved = $state(false);
let busy = $state<string | null>(null);
let replyingTo = $state<string | null>(null);
let replyText = $state('');
/** Long comments shown in full; the rest are clipped. */
let expanded = $state<string[]>([]);

const key = $derived(checkoutKey ?? checkout.sessionId ?? 'clone');
/** The checkout the comments are of; a derived string, so a poll that rebuilds the repo object does not count as a change. */
const target = $derived(`${scopeId}|${key}`);
const owner = $derived(checkout.sessionId);
const sorted = $derived(sortComments(data?.items ?? []));
const open = $derived(sorted.filter((item) => !item.handledBy));
const handled = $derived(sorted.filter((item) => item.handledBy && !item.resolved));
const resolved = $derived(sorted.filter((item) => item.resolved));
$effect(() => { openCount = data ? open.length : null; });
const chosen = $derived(picked.length ? open.filter((item) => picked.includes(item.id)) : open);

/** Reads the comments again; what is shown stays until the answer replaces it. */
async function load() {
  const at = target;
  const [scope, checkoutId] = [scopeId, key];
  loading = true;
  try {
    const next = await api.get<PrComments>(`/api/scopes/${scope}/git/comments?checkout=${encodeURIComponent(checkoutId)}`);
    if (at !== untrack(() => target)) return;
    seen.set(at, next);
    data = next;
    error = null;
    picked = picked.filter((id) => next.items.some((item) => item.id === id && !item.handledBy));
  } catch (cause) {
    if (at === untrack(() => target)) error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading = false;
  }
}

// Another checkout starts from what was last read for it (or nothing) and reads it again; the same one refreshes in place.
$effect(() => {
  const at = target;
  untrack(() => {
    data = seen.get(at) ?? null;
    error = null;
    picked = [];
    replyingTo = null;
    void load();
  });
});

$effect(() => {
  void target;
  const timer = setInterval(() => { if (!document.hidden && store.tab === 'workspace' && !loading && !busy) void load(); }, POLL_MS);
  return () => clearInterval(timer);
});

function toggle(id: string) {
  picked = picked.includes(id) ? picked.filter((entry) => entry !== id) : [...picked, id];
}

async function run(label: string, action: () => Promise<void>) {
  if (busy) return;
  busy = label;
  try {
    await action();
  } catch (cause) {
    store.toast('error', cause instanceof Error ? cause.message : String(cause));
  } finally {
    busy = null;
  }
}

const context = () => ({ repo: data!.pr.repo, pr: data!.pr, branch: checkout.branch, items: chosen });

function triage() {
  void run('triage', async () => {
    const session = await api.post<SessionSummary>(`/api/scopes/${scopeId}/git/triage`, {
      checkout: key,
      ids: picked.length ? picked : undefined,
    });
    await store.refreshState();
    onOpenSession(session.id);
  });
}

/** Sends the prompt to the owning session, or starts a session in the clone or folder. */
async function send(prompt: string, title: string) {
  if (owner) {
    await api.post(`/api/sessions/${owner}/message`, { text: prompt });
    onOpenSession(owner);
  } else {
    await store.createSession({ prompt, title });
  }
}

/** Puts the prompt in the owning session's composer, or a new session's, to edit before sending. */
function edit(prompt: string) {
  if (owner) {
    onOpenSession(owner);
    store.prefillComposer(owner, prompt);
  } else {
    store.newSessionIn(scopeId);
    store.prefillComposer(null, prompt);
  }
}

function handoff(mode: 'send' | 'edit') {
  const prompt = handoffPrompt(context());
  if (!prompt) {
    store.toast('warn', 'These comments are too long for one message: pick fewer.');
    return;
  }
  if (mode === 'edit') edit(prompt);
  else void run('handoff', () => send(prompt, `Address PR #${data!.pr.number} comments`));
}

function discuss() {
  const prompt = discussPrompt(context());
  if (!prompt) store.toast('warn', 'These comments are too long for one message: pick fewer.');
  else edit(prompt);
}

function reply(item: PrCommentItem) {
  const body = replyText.trim();
  if (!body) return;
  void run(`reply:${item.id}`, async () => {
    await api.post(`/api/scopes/${scopeId}/git/reply`, { checkout: key, kind: item.kind, commentId: item.commentId, body });
    replyingTo = null;
    replyText = '';
    store.toast('info', `Replied to #${item.n}`);
    await load();
  });
}

function resolve(item: PrCommentItem) {
  void run(`resolve:${item.id}`, async () => {
    await api.post(`/api/scopes/${scopeId}/git/resolve`, { checkout: key, threadId: item.id });
    store.toast('info', `Resolved #${item.n}`);
    await load();
  });
}

const where = (item: PrCommentItem) => (item.kind === 'thread' ? `${item.path ?? '?'}${item.line ? `:${item.line}` : ''}` : 'general comment');
</script>

{#snippet comment(item: PrCommentItem)}
  <li class="hl-prc-item" class:handled={!!item.handledBy} data-comment={item.n}>
    <div class="hl-prc-head">
      {#if !item.handledBy}
        <input type="checkbox" checked={picked.includes(item.id)} onchange={() => toggle(item.id)} aria-label={`Pick comment #${item.n}`} />
      {/if}
      <span class="hl-prc-n">#{item.n}</span>
      <span class="hl-prc-author">{userLabel(item.author, item.authorName)}{item.bot ? ' (bot)' : ''}</span>
      <span class="hl-prc-where" title={where(item)}>{where(item)}</span>
      {#if item.outdated}<Chip tone="warn" title="Later commits moved the code under it">outdated</Chip>{/if}
      {#if item.handledBy}<Chip tone="ok">{HANDLED_LABELS[item.handledBy]}</Chip>{/if}
      {#if item.messages.length > 1}<Chip title="Messages in the thread">{item.messages.length} messages</Chip>{/if}
      <span class="grow"></span>
      {#if item.kind === 'thread' && !item.resolved}
        <Button size="sm" disabled={!!busy} title="Resolve the thread on GitHub" onclick={() => resolve(item)}>
          {#if busy === `resolve:${item.id}`}<Spinner size={10} />{:else}<Icon name="check" size={12} />{/if}Resolve
        </Button>
      {/if}
      <Button size="sm" title="Write a reply" onclick={() => { replyingTo = replyingTo === item.id ? null : item.id; replyText = ''; }}>
        <Icon name="message-square" size={12} />Reply
      </Button>
      {#if item.url}
        <IconButton icon="arrow-up-right" label="Open on GitHub" onclick={() => openExternal(item.url!)} />
      {/if}
    </div>
    <div class="hl-prc-body" class:clipped={item.body.length > 600 && !expanded.includes(item.id)}><Markdown text={item.body} github /></div>
    {#if item.body.length > 600}
      <button type="button" class="hl-prc-more" onclick={() => { expanded = expanded.includes(item.id) ? expanded.filter((id) => id !== item.id) : [...expanded, item.id]; }}>
        {expanded.includes(item.id) ? 'Show less' : 'Show more'}
      </button>
    {/if}
    {#if item.messages.length > 1}
      <details class="hl-prc-thread">
        <summary>{item.messages.length - 1} more message{item.messages.length === 2 ? '' : 's'}</summary>
        {#each item.messages.slice(1) as message, index (index)}
          <div class="hl-prc-reply"><b>{userLabel(message.author, message.authorName)}</b><Markdown text={message.body} github /></div>
        {/each}
      </details>
    {/if}
    {#if replyingTo === item.id}
      <div class="hl-prc-replybox">
        <Textarea rows={3} bind:value={replyText} placeholder={`Reply to #${item.n} on GitHub…`} aria-label={`Reply to comment #${item.n}`} onkeydown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) reply(item); if (event.key === 'Escape') replyingTo = null; }} />
        <div class="hl-row">
          <Button disabled={!replyText.trim() || !!busy} onclick={() => reply(item)}>
            {#if busy === `reply:${item.id}`}<Spinner size={11} />{:else}<Icon name="upload" size={13} />{/if}Send reply
          </Button>
          <Button onclick={() => (replyingTo = null)}>Cancel</Button>
          <span class="ws-faint small">Posts to GitHub as you.</span>
        </div>
      </div>
    {/if}
  </li>
{/snippet}

<section class="hl-prc" aria-label="Review comments">
  <div class="hl-prc-top">
    <h3>{data ? `Review comments · PR #${data.pr.number}` : 'Review comments'}</h3>
    {#if data}<span class="ws-faint small">{open.length} open · {handled.length} handled · {resolved.length} resolved{data.complete ? '' : ' · more on GitHub'}</span>{/if}
    <span class="grow"></span>
    <IconButton icon="rotate-cw" label="Refresh the review comments" disabled={loading} onclick={() => void load()} busy={loading} />
  </div>

  {#if error}
    <div class="banner banner-error small">{data ? `Could not refresh: ${error}` : error}</div>
  {/if}
  {#if !data}
    {#if !error}<p class="ws-faint small"><Spinner size={10} /> Reading the comments…</p>{/if}
  {:else}
    {#if open.length}
      <div class="hl-prc-actions">
        <span class="ws-faint small">{picked.length ? `${picked.length} picked` : `all ${open.length} open`}:</span>
        <Button disabled={!!busy} onclick={triage} title="A read-only session triages them with the pr-comment-triage skill: meaning, verdict, complexity, bucket and a draft reply">
          {#if busy === 'triage'}<Spinner size={11} />{:else}<Icon name="scan-search" size={13} />{/if}Triage with agent
        </Button>
        <Button disabled={!!busy} onclick={() => handoff('send')} title={owner ? 'Send them to the session that owns this worktree, to change the code' : 'Start a session in this checkout that changes the code'}>
          {#if busy === 'handoff'}<Spinner size={11} />{:else}<Icon name="arrow-right" size={13} />{/if}Hand off
        </Button>
        <Button disabled={!!busy} onclick={() => handoff('edit')} title="Put the hand-off prompt in the message box first">
          <Icon name="pencil" size={13} />Edit prompt first
        </Button>
        <Button disabled={!!busy} onclick={discuss} title="Ask about them without changing anything">
          <Icon name="message-square" size={13} />Discuss
        </Button>
      </div>
      <ul class="hl-prc-list">
        {#each open as item (item.id)}{@render comment(item)}{/each}
      </ul>
    {:else}
      <p class="ws-faint small">No open review comments.</p>
    {/if}
    {#if handled.length}
      <Button size="sm" onclick={() => (showHandled = !showHandled)} aria-expanded={showHandled}>
        <Icon name={showHandled ? 'chevron-up' : 'chevron-down'} size={12} />{handled.length} handled
      </Button>
      {#if showHandled}
        <ul class="hl-prc-list">
          {#each handled as item (item.id)}{@render comment(item)}{/each}
        </ul>
      {/if}
    {/if}
    {#if resolved.length}
      <Button size="sm" onclick={() => (showResolved = !showResolved)} aria-expanded={showResolved}>
        <Icon name={showResolved ? 'chevron-up' : 'chevron-down'} size={12} />{resolved.length} resolved
      </Button>
      {#if showResolved}
        <ul class="hl-prc-list">
          {#each resolved as item (item.id)}{@render comment(item)}{/each}
        </ul>
      {/if}
    {/if}
  {/if}
</section>

<style>
  .hl-prc { display: grid; gap: 8px; margin-top: 14px; border-top: 1px solid var(--border); padding-top: 10px; }
  .hl-prc-top { display: flex; align-items: center; gap: 8px; }
  .hl-prc-top h3 { font-size: 13px; margin: 0; }
  .hl-prc-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .hl-prc-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .hl-prc-item { border: 1px solid var(--border-strong); padding: 7px 9px; display: grid; gap: 5px; background: #1d1a16; }
  .hl-prc-item.handled { opacity: .72; }
  .hl-prc-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; }
  .hl-prc-n { font: 11px var(--mono); color: var(--primary); }
  .hl-prc-author { font-weight: 600; }
  .hl-prc-where { font: 11px var(--mono); color: var(--muted); max-width: 40ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-prc-body, .hl-prc-reply { font-size: 12.5px; line-height: 1.45; overflow-wrap: anywhere; min-width: 0; }
  .hl-prc-body :global(.hl-prose > :first-child), .hl-prc-reply :global(.hl-prose > :first-child) { margin-top: 0; }
  .hl-prc-body :global(.hl-prose > :last-child), .hl-prc-reply :global(.hl-prose > :last-child) { margin-bottom: 0; }
  .hl-prc-body :global(table) { display: block; max-width: 100%; overflow-x: auto; }
  .hl-prc-body.clipped { max-height: 16em; overflow: hidden; mask-image: linear-gradient(to bottom, #000 75%, transparent); }
  .hl-prc-more { justify-self: start; background: none; border: 0; padding: 0; cursor: pointer; font-size: 11.5px; color: var(--accent); }
  .hl-prc-thread > summary { cursor: pointer; font-size: 11.5px; color: var(--muted); }
  .hl-prc-reply { padding: 4px 0 0 10px; border-left: 2px solid var(--border-strong); margin-top: 4px; }
  .hl-prc-replybox { display: grid; gap: 6px; }
  .hl-prc-replybox :global(textarea) { resize: vertical; background: #241f1b; color: var(--text); border: 1px solid var(--border-strong); font: 12.5px/1.45 var(--sans); padding: 5px 7px; }
</style>
