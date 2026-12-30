<script module lang="ts">
  import type { PrComments as PrCommentsData } from '@howlness/protocol';
  /** The last comments read per checkout, so coming back to the tab shows them at once while they refresh. */
  const seen = new Map<string, PrCommentsData>();
  const POLL_MS = 60_000;
</script>

<script lang="ts">
import Loading from '../ui/Loading.svelte';
import { untrack } from 'svelte';
import Textarea from '../ui/Textarea.svelte';
import Chip from '../ui/Chip.svelte';
import Button from '../ui/Button.svelte';
/**
 * The review comments of a checkout's pull request, in the Source control tab
 * (the legacy tool's PR comments card): open ones first, each with reply, resolve and a
 * GitHub link; pick some (or none = every open one) to triage them in a
 * read-only session, hand them to the session that owns the checkout, or put a
 * prompt in a composer to edit or discuss first. Nothing here posts to GitHub
 * unless the user sends a reply or resolves a thread.
 */
import type { AddressedStatus, PrCommentItem, PrComments, ScopeGitRepo, SessionSummary } from '@howlness/protocol';
import { api } from '../api';
import { openExternal } from '../shell';
import { ADDRESSED_LABELS, discussPrompt, handoffPrompt, HANDLED_LABELS, isAddressedComment, isOpenComment, sortComments, userLabel } from '../sourceControl';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import IconButton from '../ui/IconButton.svelte';
import Spinner from './Spinner.svelte';
import PrCommentCode from './PrCommentCode.svelte';
import { FILE_KIND_COLORS, fileKind } from '../fileTypes';
import { readCommentFolds, writeCommentFolds, type CommentFolds } from '../prCommentState';

let {
  scopeId,
  checkout,
  checkoutKey = null,
  openCount = $bindable(null),
  onCommentsChanged,
  onOpenSession,
}: {
  scopeId: string;
  checkout: ScopeGitRepo;
  /** The checkout key for the routes when it is not the session id or the clone (`dir:<folder>`). */
  checkoutKey?: string | null;
  /** The number of open comments, once read (for a tab label). */
  openCount?: number | null;
  onCommentsChanged: () => Promise<void>;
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
let folded = $state<CommentFolds>({});

const key = $derived(checkoutKey ?? checkout.sessionId ?? 'clone');
const checkoutTarget = $derived(`${scopeId}|${key}`);
/** Include the PR identity so switching branches in the same checkout does not leave the old comments on screen. */
const target = $derived(`${checkoutTarget}|${checkout.pr?.url ?? ''}`);
const owner = $derived(checkout.sessionId);
const sorted = $derived(sortComments(data?.items ?? []));
const open = $derived(sorted.filter(isOpenComment));
const handledAll = $derived(sorted.filter((item) => !item.resolved && (isAddressedComment(item) || !!item.handledBy)));
const resolved = $derived(sorted.filter((item) => item.resolved));
$effect(() => { openCount = data ? open.length : null; });
const chosen = $derived(picked.length ? open.filter((item) => picked.includes(item.id)) : open);
const viewKey = $derived(data ? `${checkoutTarget}|${data.pr.repo}|${data.pr.number}` : null);
const visible = $derived([...open, ...(showHandled ? handledAll : []), ...(showResolved ? resolved : [])]);
const allFolded = $derived(visible.length > 0 && visible.every((item) => folded[item.id]));

$effect(() => { folded = viewKey ? readCommentFolds(viewKey) : {}; });

function fold(id: string, value = !folded[id]) {
  folded = { ...folded, [id]: value };
  if (viewKey) writeCommentFolds(viewKey, folded);
}

function foldAll() {
  const value = !allFolded;
  folded = { ...folded, ...Object.fromEntries(visible.map((item) => [item.id, value])) };
  if (viewKey) writeCommentFolds(viewKey, folded);
}

const peek = (body: string) => body.replace(/```[\s\S]*?```/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#>*_`~|]/g, '').replace(/\s+/g, ' ').trim();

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
    picked = picked.filter((id) => next.items.some((item) => item.id === id && isOpenComment(item)));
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
    await Promise.all([load(), onCommentsChanged()]);
  });
}

function resolve(item: PrCommentItem) {
  void run(`resolve:${item.id}`, async () => {
    await api.post(`/api/scopes/${scopeId}/git/resolve`, { checkout: key, threadId: item.id });
    store.toast('info', `Resolved #${item.n}`);
    await Promise.all([load(), onCommentsChanged()]);
  });
}

function markAddressed(item: PrCommentItem, status: AddressedStatus | null) {
  void run(`mark:${item.id}`, async () => {
    await api.post(`/api/scopes/${scopeId}/git/comments/addressed`, { checkout: key, id: item.id, kind: item.kind, commentId: item.commentId, status });
    await Promise.all([load(), onCommentsChanged()]);
  });
}

const where = (item: PrCommentItem) => (item.kind === 'thread' ? `${item.path ?? '?'}${item.line ? `:${item.line}` : ''}` : 'general comment');
</script>

{#snippet comment(item: PrCommentItem)}
  <li class="hl-prc-item" class:handled={!!item.handledBy || isAddressedComment(item)} data-comment={item.n}>
    <div class="hl-prc-head">
      <IconButton icon={folded[item.id] ? 'chevron-right' : 'chevron-down'} bare expanded={!folded[item.id]}
        label={`${folded[item.id] ? 'Expand' : 'Collapse'} comment #${item.n}`} onclick={() => fold(item.id)} />
      {#if isOpenComment(item)}
        <label class="hl-prc-pick"><input type="checkbox" checked={picked.includes(item.id)} onchange={() => toggle(item.id)} aria-label={`Pick comment #${item.n}`} /></label>
      {/if}
      <span class="hl-prc-n">#{item.n}</span>
      <span class="hl-prc-author">{userLabel(item.author, item.authorName)}{item.bot ? ' (bot)' : ''}</span>
      <span class="hl-prc-where" class:hl-prc-file={!!item.path} style={item.path ? `--ft:${FILE_KIND_COLORS[fileKind(item.path)]}` : undefined} title={where(item)}>
        {#if item.path}<Icon name={fileKind(item.path) === 'other' ? 'file-text' : 'file-code'} size={12} />{/if}{where(item)}
      </span>
      {#if item.outdated}<Chip tone="warn" title="Later commits moved the code under it">outdated</Chip>{/if}
      {#if item.handledBy}<Chip tone="ok">{HANDLED_LABELS[item.handledBy]}</Chip>{/if}
      {#if item.addressed?.status}<Chip tone={item.addressed.status === 'addressed' ? 'ok' : 'err'} quiet={item.addressed.status !== 'addressed'} title={item.addressed.evidence || 'Marked by you'}>{ADDRESSED_LABELS[item.addressed.status]}</Chip>{/if}
      {#if item.messages.length > 1}<Chip title="Messages in the thread">{item.messages.length} messages</Chip>{/if}
      <span class="grow"></span>
      {#if !item.resolved}
        {#if isAddressedComment(item)}
          <Button size="sm" quiet disabled={!!busy} title="Put this comment back in the open list" onclick={() => markAddressed(item, null)}>
            {#if busy === `mark:${item.id}`}<Spinner size={10} />{/if}Clear the mark
          </Button>
        {:else}
          <Button size="sm" quiet disabled={!!busy} title="Stop counting this comment as open" onclick={() => markAddressed(item, 'addressed')}>
            {#if busy === `mark:${item.id}`}<Spinner size={10} />{/if}Mark as addressed
          </Button>
        {/if}
      {/if}
      {#if item.kind === 'thread' && !item.resolved}
        <Button size="sm" disabled={!!busy} title="Resolve the thread on GitHub" onclick={() => resolve(item)}>
          {#if busy === `resolve:${item.id}`}<Spinner size={10} />{:else}<Icon name="check" size={12} />{/if}Resolve
        </Button>
      {/if}
      <Button size="sm" title="Write a reply" onclick={() => { replyingTo = replyingTo === item.id ? null : item.id; replyText = ''; fold(item.id, false); }}>
        <Icon name="message-square" size={12} />Reply
      </Button>
      {#if item.url}
        <IconButton action="open-github" label="Open on GitHub" onclick={() => openExternal(item.url!)} />
      {/if}
    </div>
    {#if folded[item.id]}
      <button type="button" class="hl-prc-peek" onclick={() => fold(item.id, false)} title="Expand the whole comment">{peek(item.body) || 'View comment'}</button>
    {:else}
    {#if item.diffHunk}
      <PrCommentCode {item} />
    {:else if item.kind === 'thread'}
      <span class="hl-prc-note small">No code diff provided by GitHub{item.outdated ? ' for this outdated thread' : ''}.</span>
    {/if}
    <div class="hl-prc-body"><Markdown text={item.body} github /></div>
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
            {#if busy === `reply:${item.id}`}<Spinner size={11} />{:else}<Icon name="send" size={13} />{/if}Send reply
          </Button>
          <Button onclick={() => (replyingTo = null)}>Cancel</Button>
          <span class="ws-faint small">Posts to GitHub as you.</span>
        </div>
      </div>
    {/if}
    {/if}
  </li>
{/snippet}

<section class="hl-prc" aria-label="Review comments">
  <div class="hl-prc-top">
    <h3>{data ? `Review comments · PR #${data.pr.number}` : 'Review comments'}</h3>
    {#if data}<span class="hl-prc-note small">{open.length} open · {handledAll.length} handled · {resolved.length} resolved{data.complete ? '' : ' · more on GitHub'}</span>{/if}
    <span class="grow"></span>
    {#if visible.length}
      <Button size="sm" onclick={foldAll}>{allFolded ? 'Expand all' : 'Collapse all'}</Button>
    {/if}
    <IconButton action="refresh" label="Refresh the review comments" disabled={loading} onclick={() => void load()} busy={loading} />
  </div>

  {#if error}
    <div class="banner banner-error small">{data ? `Could not refresh: ${error}` : error}</div>
  {/if}
  {#if !data}
    {#if !error}<Loading what="the comments" />{/if}
  {:else}
    {#if open.length}
      <section class="hl-prc-ai" aria-label="AI assistance for review comments">
        <div class="hl-prc-ai-head"><b><Icon name="sparkles" size={13} />AI assistance</b>
          <span class="hl-prc-scope small">{picked.length ? `${chosen.length} selected ${chosen.length === 1 ? 'comment' : 'comments'}` : `All ${open.length} open comments`} · Pick checkboxes to limit the scope.</span>
        </div>
        <div class="hl-prc-actions">
          <div class="hl-prc-action">
            <Button variant="primary" disabled={!!busy} onclick={triage} busy={busy === 'triage'} icon="sparkles">Analyze with AI</Button>
            <span>Read-only analysis and draft replies. No code changes or GitHub posts.</span>
          </div>
          <div class="hl-prc-action">
            <Button disabled={!!busy} onclick={() => handoff('send')} busy={busy === 'handoff'} icon="sparkles">Fix with AI</Button>
            <span>{owner ? 'Sends comments to the checkout’s agent.' : 'Starts an agent in this workspace.'} The agent can change code.</span>
          </div>
          <div class="hl-prc-action">
            <Button disabled={!!busy} onclick={() => handoff('edit')} icon="pencil">Prepare AI fix prompt</Button>
            <span>Edit the instructions before sending. Does not start AI yet.</span>
          </div>
          <div class="hl-prc-action">
            <Button disabled={!!busy} onclick={discuss} action="ask">Ask AI about comments</Button>
            <span>Prepares a question in the composer. You choose when to send.</span>
          </div>
        </div>
      </section>
      <ul class="hl-prc-list">
        {#each open as item (item.id)}{@render comment(item)}{/each}
      </ul>
    {:else}
      <p class="hl-prc-note small">No open review comments.</p>
    {/if}
    {#if handledAll.length}
      <Button size="sm" onclick={() => (showHandled = !showHandled)} aria-expanded={showHandled}>
        <Icon name={showHandled ? 'chevron-down' : 'chevron-right'} size={12} />{handledAll.length} handled
      </Button>
      {#if showHandled}
        <ul class="hl-prc-list">
          {#each handledAll as item (item.id)}{@render comment(item)}{/each}
        </ul>
      {/if}
    {/if}
    {#if resolved.length}
      <Button size="sm" onclick={() => (showResolved = !showResolved)} aria-expanded={showResolved}>
        <Icon name={showResolved ? 'chevron-down' : 'chevron-right'} size={12} />{resolved.length} resolved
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
  .hl-prc { display: grid; gap: 6px; min-width: 0; }
  .hl-prc-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .hl-prc-top h3 { font-size: var(--type-control); margin: 0; }
  .hl-prc-ai { border: 1px solid var(--border); background: var(--surface); padding: 6px; display: grid; gap: 6px; }
  .hl-prc-ai-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .hl-prc-ai-head b { display: inline-flex; align-items: center; gap: 4px; font-size: var(--type-hint); color: var(--primary); }
  .hl-prc-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  .hl-prc-action { display: grid; align-content: start; justify-items: start; gap: 3px; min-width: 0; }
  .hl-prc-action > span { font-size: var(--type-hint); line-height: 1.35; color: var(--text); opacity: .85; }
  .hl-prc-scope { color: var(--text); opacity: .85; }
  @container (max-width: 460px) { .hl-prc-actions { grid-template-columns: 1fr; } }
  .hl-prc-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .hl-prc-item { border: 1px solid var(--border-strong); padding: 4px 6px; display: grid; gap: 4px; background: var(--surface); min-width: 0; }
  .hl-prc-item.handled { opacity: .72; }
  .hl-prc-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: var(--type-hint); }
  .hl-prc-pick { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; cursor: pointer; }
  .hl-prc-head :global(.ws-btn-tiny) { min-height: 24px; }
  .hl-prc-note { color: var(--muted); }
  .hl-prc-n { font: var(--type-code) var(--mono); color: var(--primary); }
  .hl-prc-author { font-weight: 600; }
  .hl-prc-where { font: var(--type-code) var(--mono); color: var(--muted); max-width: 40ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-prc-file { display: inline-flex; align-items: center; gap: 4px; color: color-mix(in srgb, var(--ft) 38%, var(--text)); }
  .hl-prc-file :global(.hl-ico) { flex: none; color: var(--ft); }
  .hl-prc-body, .hl-prc-reply { font-size: var(--type-hint); line-height: 1.45; overflow-wrap: anywhere; min-width: 0; }
  .hl-prc-body :global(.hl-prose > :first-child), .hl-prc-reply :global(.hl-prose > :first-child) { margin-top: 0; }
  .hl-prc-body :global(.hl-prose > :last-child), .hl-prc-reply :global(.hl-prose > :last-child) { margin-bottom: 0; }
  .hl-prc-body :global(table) { display: block; max-width: 100%; overflow-x: auto; }
  .hl-prc-body :global(th) { color: var(--muted); }
  .hl-prc-peek { min-width: 0; min-height: 24px; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background: none; border: 0; padding: 0 0 0 30px; text-align: left; cursor: pointer; font: var(--type-hint) var(--sans); color: var(--muted); }
  .hl-prc-peek:hover { color: var(--text); }
  .hl-prc-peek:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
  .hl-prc-thread > summary { cursor: pointer; font-size: var(--type-hint); color: var(--muted); }
  .hl-prc-reply { padding: 4px 0 0 10px; border-left: 2px solid var(--border-strong); margin-top: 4px; }
  .hl-prc-replybox { display: grid; gap: 6px; }
  .hl-prc-replybox :global(textarea) { resize: vertical; background: var(--surface-field); color: var(--text); border: 1px solid var(--border-strong); font: var(--type-hint)/1.45 var(--sans); padding: 5px 7px; }
</style>
