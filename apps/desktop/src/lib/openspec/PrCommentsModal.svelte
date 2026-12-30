<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import Dialog from '../ui/Dialog.svelte';
import type { AddressedStatus, PrCodeWindow, PrCommentItem } from '@howlness/protocol';
import Chip from '../ui/Chip.svelte';
import Markdown from '../components/Markdown.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import PrCommentCode from '../components/PrCommentCode.svelte';
import { openExternal } from '../shell';
import { ADDRESSED_LABELS, HANDLED_LABELS, isAddressedComment, userLabel } from '../sourceControl';
import { commentGroups } from './prCommentsGroups';

/**
 * Every review comment of one pull request, grouped as open, addressed, handled and resolved. Replies stay in Source control;
 * a comment can be marked addressed or have that mark cleared here. With `triage` it becomes the picker of the comments to
 * triage: open and handled comments get a checkbox, addressed and resolved ones are left out of the pick.
 */
let { label, items, loadCode = null, triage = null, onMark = null, onClose }: {
  label: string;
  items: PrCommentItem[];
  /** Reads lines of a file in the pull request's checkout; null when the checkout is not known. */
  loadCode?: ((file: string, from: number, to: number) => Promise<PrCodeWindow>) | null;
  /** Turns the modal into the triage picker; `onRun` gets the ids of the picked comments. */
  triage?: { busy: boolean; onRun: (ids: string[]) => void } | null;
  /** Marks one comment addressed, or clears the mark with `null`. */
  onMark?: ((item: PrCommentItem, status: AddressedStatus | null) => Promise<boolean>) | null;
  onClose: () => void;
} = $props();

const allGroups = $derived(commentGroups(items));
const groups = $derived(commentGroups(items, !!triage));
const resolvedCount = $derived(allGroups.find((group) => group.key === 'resolved')?.list.length ?? 0);

/** Triage: the picked ids, until the user touches a checkbox the open comments are the pick. */
let picked = $state<string[] | null>(null);
let showCode = $state(true);
let marking = $state<string | null>(null);
const selectable = $derived(new Set(groups.filter((group) => group.pickable).flatMap((group) => group.list.map((item) => item.id))));
const selected = $derived((picked ?? allGroups.find((group) => group.key === 'open')!.list.map((item) => item.id)).filter((id) => selectable.has(id)));

async function mark(item: PrCommentItem, status: AddressedStatus | null): Promise<void> {
  if (!onMark || marking) return;
  marking = item.id;
  try {
    await onMark(item, status);
  } catch {
    // The caller shows why the mark could not be saved; the old state stays on screen.
  } finally {
    marking = null;
  }
}
const isPicked = (id: string) => selected.includes(id);
function toggle(id: string): void {
  picked = isPicked(id) ? selected.filter((entry) => entry !== id) : [...selected, id];
}
const countIn = (list: PrCommentItem[]) => list.filter((item) => isPicked(item.id)).length;
function setGroup(list: PrCommentItem[], on: boolean): void {
  const ids = new Set(list.map((item) => item.id));
  picked = [...selected.filter((id) => !ids.has(id)), ...(on ? list.map((item) => item.id) : [])];
}
const selectOnly = (list: PrCommentItem[]) => { picked = list.map((item) => item.id); };
const jump = (key: string) => document.getElementById(`pcm-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
const where = (item: PrCommentItem) => (item.kind === 'thread' ? `${item.path ?? '?'}${item.line ? `:${item.line}` : ''}` : 'Conversation');
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');

/** Folded comments show one line (author and the start of the comment), so the rest of the list fits on screen. */
let folded = $state<Record<string, boolean>>({});
const listed = $derived(groups.flatMap((group) => group.list));
const allFolded = $derived(listed.length > 0 && listed.every((item) => folded[item.id]));
const toggleFold = (id: string) => { folded[id] = !folded[id]; };
const foldAll = (on: boolean) => { folded = on ? Object.fromEntries(listed.map((item) => [item.id, true])) : {}; };
/** The comment as one plain line: code blocks, markdown marks and line breaks dropped. */
const peek = (body: string) => body.replace(/```[\s\S]*?```/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#>*_`~]/g, '').replace(/\s+/g, ' ').trim();

</script>

<Dialog viewer title={triage ? 'Triage comments' : 'Review comments'} subtitle={label} label={triage ? `Triage the comments of ${label}` : `Review comments of ${label}`} icon={triage ? 'scan-search' : 'message-square'} width={760} bodyClass="pcm-body" locked={!!triage?.busy} onclose={onClose}>
  {#snippet bar()}
    {#if triage}
      <div class="pcm-bar">
        <span class="ws-faint small">Pick the comments a read-only agent should triage.</span>
        <span class="grow"></span>
        {#each groups as group (group.key)}
          {#if group.list.length}<button type="button" class="pcm-jump" onclick={() => jump(group.key)}>{group.title} <b>{group.pickable ? `${countIn(group.list)}/${group.list.length}` : group.list.length}</b></button>{/if}
        {/each}
        <button type="button" class="pcm-link" disabled={groups[0]!.list.length === 0} onclick={() => selectOnly(groups[0]!.list)}>Only open</button>
        <button type="button" class="pcm-link" onclick={() => (picked = [...selectable])}>All</button>
        <button type="button" class="pcm-link" disabled={selected.length === 0} onclick={() => (picked = [])}>None</button>
        <label class="pcm-toggle small"><input type="checkbox" bind:checked={showCode} />Show code</label>
        <button type="button" class="pcm-link" disabled={listed.length === 0} onclick={() => foldAll(!allFolded)}>{allFolded ? 'Expand all' : 'Collapse all'}</button>
      </div>
    {:else if listed.length > 1}
      <div class="pcm-bar">
        <span class="grow"></span>
        <button type="button" class="pcm-link" onclick={() => foldAll(!allFolded)}>{allFolded ? 'Expand all' : 'Collapse all'}</button>
      </div>
    {/if}
  {/snippet}
      {#if items.length === 0 || (triage && groups.every((group) => group.list.length === 0))}
        <EmptyState line>{items.length === 0 ? 'No comments.' : 'Nothing is waiting: every comment is resolved.'}</EmptyState>
      {/if}
      {#each groups as group (group.key)}
        {#if group.list.length}
          <section id={`pcm-${group.key}`} class="pcm-section">
            <h4 class="pcm-h" class:pcm-sticky={!!triage}>
              {#if triage && group.pickable}
                <label class="pcm-all">
                  <input type="checkbox" aria-label={`Select every ${group.title.toLowerCase()} comment`} checked={countIn(group.list) === group.list.length} indeterminate={countIn(group.list) > 0 && countIn(group.list) < group.list.length} onchange={(event) => setGroup(group.list, event.currentTarget.checked)} />
                  {group.title}
                </label>
              {:else}
                {group.title}
              {/if}
              <span class="ws-faint">({group.list.length}) · {group.hint}</span>
              {#if triage && group.pickable}<span class="grow"></span><span class="pcm-count" class:on={countIn(group.list) > 0}>{countIn(group.list)} selected</span>{/if}
            </h4>
            {#each group.list as item (item.id)}
              {@const isFolded = !!folded[item.id]}
              <article class="pcm-item" class:dim={group.key === 'resolved'} class:pcm-picked={!!triage && isPicked(item.id)} class:pcm-folded={isFolded}>
                <div class="pcm-meta">
                  <IconButton icon={isFolded ? 'chevron-right' : 'chevron-down'} bare expanded={!isFolded}
                    label={`${isFolded ? 'Expand' : 'Collapse'} the comment on ${where(item)}`} onclick={() => toggleFold(item.id)} />
                  {#if triage && group.pickable}
                    <label class="pcm-pick"><input type="checkbox" aria-label={`Triage the comment on ${where(item)}`} checked={isPicked(item.id)} onchange={() => toggle(item.id)} /><code>{where(item)}</code></label>
                  {:else}
                    <code>{where(item)}</code>
                  {/if}
                  {#if item.outdated}<Chip>outdated</Chip>{/if}
                  {#if item.handledBy && !item.resolved}<Chip tone="ok">{HANDLED_LABELS[item.handledBy]}</Chip>{/if}
                  {#if item.addressed?.status}<Chip tone={item.addressed.status === 'addressed' ? 'ok' : 'err'} quiet={item.addressed.status !== 'addressed'} title={item.addressed.evidence || 'Marked by you'}>{ADDRESSED_LABELS[item.addressed.status]}</Chip>{/if}
                  <span class="grow"></span>
                  {#if onMark && !item.resolved}
                    {#if isAddressedComment(item)}
                      <Button size="sm" quiet disabled={!!marking} busy={marking === item.id} title="Put this comment back in the open list" onclick={() => void mark(item, null)}>Clear the mark</Button>
                    {:else}
                      <Button size="sm" quiet disabled={!!marking} busy={marking === item.id} title="Stop counting this comment as open" onclick={() => void mark(item, 'addressed')}>Mark as addressed</Button>
                    {/if}
                  {/if}
                  {#if item.url}<IconButton bare action="open-github" label="Open this comment on GitHub" onclick={() => void openExternal(item.url!)} />{/if}
                </div>
                {#if isFolded}
                  <button type="button" class="pcm-peek" title="Show the whole comment" onclick={() => toggleFold(item.id)}>
                    <b>{userLabel(item.author, item.authorName)}</b>
                    <span class="pcm-peek-text">{peek(item.body)}</span>
                    {#if item.messages.length > 1}<span class="ws-faint">· {item.messages.length - 1} {item.messages.length === 2 ? 'reply' : 'replies'}</span>{/if}
                  </button>
                {:else}
                {#if item.diffHunk && showCode}
                  <PrCommentCode {item} {loadCode} />
                {/if}
                <div class="pcm-msg">
                  <div class="pcm-who">{userLabel(item.author, item.authorName)} <span class="ws-faint">{when(item.createdAt)}</span></div>
                  <Markdown text={item.body} github />
                </div>
                {#each item.messages.slice(1) as message, index (index)}
                  <div class="pcm-msg pcm-reply">
                    <div class="pcm-who">{userLabel(message.author, message.authorName)} <span class="ws-faint">{when(message.createdAt)}</span></div>
                    <Markdown text={message.body} github />
                  </div>
                {/each}
                {/if}
              </article>
            {/each}
          </section>
        {/if}
      {/each}
  {#snippet footer()}
    {#if triage}
        <span class="small"><b>{selected.length}</b> of {selectable.size} comments selected{#if resolvedCount} <span class="ws-faint">· {resolvedCount} resolved not listed</span>{/if}</span>
        <span class="grow"></span>
        <Button disabled={triage.busy} onclick={onClose}>Cancel</Button>
        <Button variant="primary" icon="scan-search" busy={triage.busy} disabled={selected.length === 0} title="Start a read-only session that triages the picked comments with the pr-comment-triage skill" onclick={() => triage.onRun(selected)}>
          Triage {selected.length || ''} {selected.length === 1 ? 'comment' : 'comments'}
        </Button>
    {:else}
      <Button onclick={onClose}>Close</Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  :global(.pcm-body) { display: flex; flex-direction: column; }
  .pcm-h { margin: 0 0 6px; font-size: var(--type-hint); display: flex; align-items: baseline; gap: 6px; }
  .pcm-sticky { position: sticky; top: 0; z-index: 1; margin: 0 0 8px; padding: 6px 0; background: var(--bg); border-bottom: 1px solid var(--border); align-items: center; }
  .pcm-all, .pcm-pick, .pcm-toggle { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .pcm-count { font-size: var(--type-hint); color: var(--faint); }
  .pcm-count.on { color: var(--primary); }
  .pcm-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 8px 14px; border-bottom: 1px solid var(--border); }
  .pcm-jump { background: none; border: 1px solid var(--border); padding: 1px 8px; font-size: var(--type-hint); color: inherit; cursor: pointer; }
  .pcm-jump:hover { border-color: var(--primary); }
  .pcm-picked { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 7%, transparent); }
  .pcm-item { border: 1px solid var(--border); padding: 8px 10px; margin-bottom: 8px; }
  .pcm-item.dim { opacity: 0.75; }
  .pcm-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: var(--type-hint); margin-bottom: 6px; }
  .pcm-meta code { overflow-wrap: anywhere; }
  .pcm-link { background: none; border: 0; color: var(--primary); cursor: pointer; font-size: var(--type-hint); }
  .pcm-who { font-size: var(--type-hint); font-weight: 600; margin-bottom: 2px; }
  .pcm-msg { font-size: var(--type-hint); }
  .pcm-reply { margin-top: 8px; padding-left: 10px; border-left: 2px solid var(--border); }
  .pcm-link:disabled { opacity: 0.6; cursor: default; }
  .pcm-folded .pcm-meta { margin-bottom: 2px; }
  .pcm-peek {
    display: flex; align-items: baseline; gap: 6px; width: 100%; min-width: 0; padding: 0 0 0 2px;
    border: 0; background: none; color: inherit; font: inherit; font-size: var(--type-hint); text-align: left; cursor: pointer;
  }
  .pcm-peek b { flex: none; font-size: var(--type-hint); }
  .pcm-peek-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .pcm-peek:hover .pcm-peek-text { color: var(--text); }
  .pcm-peek:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
</style>
