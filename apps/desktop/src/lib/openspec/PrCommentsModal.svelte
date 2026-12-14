<script lang="ts">
import type { PrCodeWindow, PrCommentItem } from '@howlness/protocol';
import Chip from '../ui/Chip.svelte';
import Icon from '../components/Icon.svelte';
import Markdown from '../components/Markdown.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import { highlightDiff, parsePatch, type DiffRow } from '../fileDiff';
import { openExternal } from '../shell';
import { HANDLED_LABELS, sortComments, userLabel } from '../sourceControl';

/**
 * Every review comment of one pull request, grouped as open, handled and resolved. Read-only: replies stay in Source control.
 * With `triage` it becomes the picker of the comments to triage: open and unresolved comments get a checkbox, resolved ones are left out.
 */
let { label, items, loadCode = null, triage = null, onClose }: {
  label: string;
  items: PrCommentItem[];
  /** Reads lines of a file in the pull request's checkout; null when the checkout is not known. */
  loadCode?: ((file: string, from: number, to: number) => Promise<PrCodeWindow>) | null;
  /** Turns the modal into the triage picker; `onRun` gets the ids of the picked comments. */
  triage?: { busy: boolean; onRun: (ids: string[]) => void } | null;
  onClose: () => void;
} = $props();

const sorted = $derived(sortComments(items));
const allGroups = $derived([
  { key: 'open', title: 'Open', hint: 'not answered yet', list: sorted.filter((item) => !item.handledBy) },
  { key: 'handled', title: triage ? 'Unresolved' : 'Handled', hint: triage ? 'answered, but not resolved on GitHub yet' : 'answered, but still unresolved', list: sorted.filter((item) => item.handledBy && !item.resolved) },
  { key: 'resolved', title: 'Resolved', hint: 'closed on GitHub', list: sorted.filter((item) => item.resolved) },
]);
const groups = $derived(triage ? allGroups.filter((group) => group.key !== 'resolved') : allGroups);
const resolvedCount = $derived(allGroups[2]!.list.length);

/** Triage: the picked ids, until the user touches a checkbox the open comments are the pick. */
let picked = $state<string[] | null>(null);
let showCode = $state(true);
const selectable = $derived(new Set(groups.flatMap((group) => group.list.map((item) => item.id))));
const selected = $derived((picked ?? allGroups[0]!.list.map((item) => item.id)).filter((id) => selectable.has(id)));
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
/** The file lines read above and below a comment's hunk, once they were asked for. */
interface Around { open: boolean; busy: boolean; error: string | null; before: DiffRow[]; after: DiffRow[] }
let around = $state<Record<string, Around>>({});
const CONTEXT_LINES = 12;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');

/** Folded comments show one line (author and the start of the comment), so the rest of the list fits on screen. */
let folded = $state<Record<string, boolean>>({});
const listed = $derived(groups.flatMap((group) => group.list));
const allFolded = $derived(listed.length > 0 && listed.every((item) => folded[item.id]));
const toggleFold = (id: string) => { folded[id] = !folded[id]; };
const foldAll = (on: boolean) => { folded = on ? Object.fromEntries(listed.map((item) => [item.id, true])) : {}; };
/** The comment as one plain line: code blocks, markdown marks and line breaks dropped. */
const peek = (body: string) => body.replace(/```[\s\S]*?```/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#>*_`~]/g, '').replace(/\s+/g, ' ').trim();

const newLines = (rows: DiffRow[]) => rows.filter((row) => row.newLine !== undefined).map((row) => row.newLine!);
/** Current files only: an outdated comment points at code that has moved, so the lines read now would not match. */
const canExpand = (item: PrCommentItem, rows: DiffRow[]) => !!loadCode && !!item.path && !item.outdated && newLines(rows).length > 0;
const asRows = (window: PrCodeWindow, keep: (line: number) => boolean): DiffRow[] => window.lines
  .map((text, index): DiffRow => ({ kind: 'ctx', text, oldLine: window.start + index, newLine: window.start + index }))
  .filter((row) => keep(row.newLine!));

/** The hunk with the file lines read around it: above its first line and below its last (the commented one). */
function shown(rows: DiffRow[], extra: Around | undefined): DiffRow[] {
  if (!extra?.open || (!extra.before.length && !extra.after.length)) return rows;
  const head = rows[0]?.kind === 'hunk' ? [rows[0]] : [];
  return [...head, ...extra.before, ...rows.slice(head.length), ...extra.after];
}

async function toggleAround(item: PrCommentItem, rows: DiffRow[]): Promise<void> {
  const current = around[item.id];
  if (current?.busy) return;
  if (current && !current.error) {
    around[item.id] = { ...current, open: !current.open };
    return;
  }
  const lines = newLines(rows);
  const first = Math.min(...lines);
  const last = Math.max(...lines);
  around[item.id] = { open: true, busy: true, error: null, before: [], after: [] };
  try {
    const window = await loadCode!(item.path!, Math.max(1, first - CONTEXT_LINES), last + CONTEXT_LINES);
    around[item.id] = {
      open: true,
      busy: false,
      error: null,
      before: asRows(window, (line) => line < first),
      after: asRows(window, (line) => line > last),
    };
  } catch (failure) {
    around[item.id] = { open: true, busy: false, error: failure instanceof Error ? failure.message : String(failure), before: [], after: [] };
  }
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="hl-modal pcm" role="dialog" aria-modal="true" aria-label={triage ? `Triage the comments of ${label}` : `Review comments of ${label}`}>
    <header class="hl-modal-head">
      <span><Icon name={triage ? 'scan-search' : 'message-square'} size={14} /> {triage ? 'Triage comments' : 'Review comments'} · {label}</span>
      <IconButton icon="x" label="Close" onclick={onClose} />
    </header>
    {#if triage}
      <div class="pcm-bar">
        <span class="ws-faint small">Pick the comments a read-only agent should triage.</span>
        <span class="grow"></span>
        {#each groups as group (group.key)}
          {#if group.list.length}<button type="button" class="pcm-jump" onclick={() => jump(group.key)}>{group.title} <b>{countIn(group.list)}/{group.list.length}</b></button>{/if}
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
    <div class="hl-modal-body pcm-body">
      {#if items.length === 0 || (triage && groups.every((group) => group.list.length === 0))}
        <p class="ws-faint small">{items.length === 0 ? 'No comments.' : 'Nothing is waiting: every comment is resolved.'}</p>
      {/if}
      {#each groups as group (group.key)}
        {#if group.list.length}
          <section id={`pcm-${group.key}`} class="pcm-section">
            <h4 class="pcm-h" class:pcm-sticky={!!triage}>
              {#if triage}
                <label class="pcm-all">
                  <input type="checkbox" aria-label={`Select every ${group.title.toLowerCase()} comment`} checked={countIn(group.list) === group.list.length} indeterminate={countIn(group.list) > 0 && countIn(group.list) < group.list.length} onchange={(event) => setGroup(group.list, event.currentTarget.checked)} />
                  {group.title}
                </label>
              {:else}
                {group.title}
              {/if}
              <span class="ws-faint">({group.list.length}) · {group.hint}</span>
              {#if triage}<span class="grow"></span><span class="pcm-count" class:on={countIn(group.list) > 0}>{countIn(group.list)} selected</span>{/if}
            </h4>
            {#each group.list as item (item.id)}
              {@const isFolded = !!folded[item.id]}
              <article class="pcm-item" class:dim={group.key === 'resolved'} class:pcm-picked={!!triage && isPicked(item.id)} class:pcm-folded={isFolded}>
                <div class="pcm-meta">
                  <IconButton icon={isFolded ? 'chevron-right' : 'chevron-down'} bare expanded={!isFolded}
                    label={`${isFolded ? 'Expand' : 'Collapse'} the comment on ${where(item)}`} onclick={() => toggleFold(item.id)} />
                  {#if triage}
                    <label class="pcm-pick"><input type="checkbox" aria-label={`Triage the comment on ${where(item)}`} checked={isPicked(item.id)} onchange={() => toggle(item.id)} /><code>{where(item)}</code></label>
                  {:else}
                    <code>{where(item)}</code>
                  {/if}
                  {#if item.outdated}<Chip>outdated</Chip>{/if}
                  {#if item.handledBy && !item.resolved}<Chip tone="ok">{HANDLED_LABELS[item.handledBy]}</Chip>{/if}
                  <span class="grow"></span>
                  {#if item.url}<button type="button" class="pcm-link" onclick={() => void openExternal(item.url!)}>GitHub</button>{/if}
                </div>
                {#if isFolded}
                  <button type="button" class="pcm-peek" title="Show the whole comment" onclick={() => toggleFold(item.id)}>
                    <b>{userLabel(item.author, item.authorName)}</b>
                    <span class="pcm-peek-text">{peek(item.body)}</span>
                    {#if item.messages.length > 1}<span class="ws-faint">· {item.messages.length - 1} {item.messages.length === 2 ? 'reply' : 'replies'}</span>{/if}
                  </button>
                {:else}
                {#if item.diffHunk && showCode}
                  {@const all = parsePatch(item.diffHunk)}
                  {@const extra = around[item.id]}
                  {@const rows = shown(all, extra)}
                  {@const html = highlightDiff(rows, item.path ?? '')}
                  <div class="hl-diff pcm-hunk hl-syntax" aria-label="Code of the comment">
                    {#each rows as row, index (index)}
                      <div class="hl-diff-line pcm-line hl-diff-{row.kind === 'note' ? 'ctx' : row.kind}" class:pcm-target={row === all[all.length - 1]}><span class="pcm-sign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}</span><span class="pcm-text">{#if row.kind === 'hunk' || row.kind === 'note'}{row.text}{:else}{@html html[index]}{/if}</span></div>
                    {/each}
                  </div>
                  {#if canExpand(item, all)}
                    <button type="button" class="pcm-link pcm-more" disabled={extra?.busy} onclick={() => void toggleAround(item, all)}>
                      {extra?.busy ? 'Loading…' : extra?.open && !extra.error ? 'Hide surrounding code' : 'Show surrounding code'}
                    </button>
                    {#if extra?.error}<span class="pcm-err">{extra.error}</span>{/if}
                  {/if}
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
    </div>
    {#if triage}
      <footer class="pcm-foot">
        <span class="small"><b>{selected.length}</b> of {selectable.size} comments selected{#if resolvedCount} <span class="ws-faint">· {resolvedCount} resolved not listed</span>{/if}</span>
        <span class="grow"></span>
        <Button size="md" disabled={triage.busy} onclick={onClose}>Cancel</Button>
        <Button variant="primary" icon="scan-search" busy={triage.busy} disabled={selected.length === 0} title="Start a read-only session that triages the picked comments with the pr-comment-triage skill" onclick={() => triage.onRun(selected)}>
          Triage {selected.length || ''} {selected.length === 1 ? 'comment' : 'comments'}
        </Button>
      </footer>
    {/if}
  </div>
</div>

<style>
  .pcm { width: min(760px, 94vw); max-height: 86vh; display: flex; flex-direction: column; }
  .pcm-body { overflow-y: auto; display: flex; flex-direction: column; gap: 14px; flex: 1; min-height: 0; }
  .pcm-h { margin: 0 0 6px; font-size: 12.5px; display: flex; align-items: baseline; gap: 6px; }
  .pcm-sticky { position: sticky; top: 0; z-index: 1; margin: 0 0 8px; padding: 6px 0; background: var(--bg); border-bottom: 1px solid var(--border); align-items: center; }
  .pcm-all, .pcm-pick, .pcm-toggle { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .pcm-count { font-size: 11.5px; color: var(--faint); }
  .pcm-count.on { color: var(--primary); }
  .pcm-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 8px 14px; border-bottom: 1px solid var(--border); }
  .pcm-jump { background: none; border: 1px solid var(--border); border-radius: 10px; padding: 1px 8px; font-size: 11.5px; color: inherit; cursor: pointer; }
  .pcm-jump:hover { border-color: var(--primary); }
  .pcm-foot { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--border); background: var(--bg); }
  .pcm-picked { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 7%, transparent); }
  .pcm-item { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; }
  .pcm-item.dim { opacity: 0.75; }
  .pcm-meta { display: flex; align-items: center; gap: 6px; font-size: 11.5px; margin-bottom: 6px; }
  .pcm-meta code { overflow-wrap: anywhere; }
  .pcm-link { background: none; border: 0; color: var(--primary); cursor: pointer; font-size: 11.5px; }
  .pcm-who { font-size: 11.5px; font-weight: 600; margin-bottom: 2px; }
  .pcm-msg { font-size: 12.5px; }
  .pcm-reply { margin-top: 8px; padding-left: 10px; border-left: 2px solid var(--border); }
  .pcm-hunk { margin: 0 0 8px; max-height: 340px; overflow: auto; border: 1px solid var(--border); border-radius: 6px; font-size: 11px; line-height: 1.5; }
  .pcm-line { display: flex; width: max-content; min-width: 100%; white-space: pre; }
  .pcm-target { box-shadow: inset 2px 0 0 var(--primary); }
  .pcm-err { margin-left: 8px; font-size: 11.5px; color: var(--error); }
  .pcm-link:disabled { opacity: 0.6; cursor: default; }
  .pcm-sign { flex: none; width: 2ch; text-align: center; color: var(--faint); user-select: none; }
  .pcm-line.hl-diff-add .pcm-sign { color: var(--ok); }
  .pcm-line.hl-diff-del .pcm-sign { color: var(--error); }
  .pcm-text { padding-left: 6px; }
  .pcm-more { margin: -4px 0 8px; padding: 0; }
  .pcm-folded .pcm-meta { margin-bottom: 2px; }
  .pcm-peek {
    display: flex; align-items: baseline; gap: 6px; width: 100%; min-width: 0; padding: 0 0 0 2px;
    border: 0; background: none; color: inherit; font: inherit; font-size: 12px; text-align: left; cursor: pointer;
  }
  .pcm-peek b { flex: none; font-size: 11.5px; }
  .pcm-peek-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .pcm-peek:hover .pcm-peek-text { color: var(--text); }
  .pcm-peek:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
</style>
