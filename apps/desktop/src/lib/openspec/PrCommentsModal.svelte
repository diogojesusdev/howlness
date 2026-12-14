<script lang="ts">
import type { PrCodeWindow, PrCommentItem } from '@howlness/protocol';
import Chip from '../ui/Chip.svelte';
import Icon from '../components/Icon.svelte';
import Markdown from '../components/Markdown.svelte';
import IconButton from '../ui/IconButton.svelte';
import { highlightDiff, parsePatch, type DiffRow } from '../fileDiff';
import { openExternal } from '../shell';
import { HANDLED_LABELS, sortComments, userLabel } from '../sourceControl';

/** Every review comment of one pull request, grouped as open, handled and resolved. Read-only: replies stay in Source control. */
let { label, items, loadCode = null, onClose }: {
  label: string;
  items: PrCommentItem[];
  /** Reads lines of a file in the pull request's checkout; null when the checkout is not known. */
  loadCode?: ((file: string, from: number, to: number) => Promise<PrCodeWindow>) | null;
  onClose: () => void;
} = $props();

const sorted = $derived(sortComments(items));
const groups = $derived([
  { key: 'open', title: 'Open', hint: 'not answered yet', list: sorted.filter((item) => !item.handledBy) },
  { key: 'handled', title: 'Handled', hint: 'answered, but still unresolved', list: sorted.filter((item) => item.handledBy && !item.resolved) },
  { key: 'resolved', title: 'Resolved', hint: 'closed on GitHub', list: sorted.filter((item) => item.resolved) },
]);
const where = (item: PrCommentItem) => (item.kind === 'thread' ? `${item.path ?? '?'}${item.line ? `:${item.line}` : ''}` : 'Conversation');
/** The file lines read above and below a comment's hunk, once they were asked for. */
interface Around { open: boolean; busy: boolean; error: string | null; before: DiffRow[]; after: DiffRow[] }
let around = $state<Record<string, Around>>({});
const CONTEXT_LINES = 12;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');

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
  <div class="hl-modal pcm" role="dialog" aria-modal="true" aria-label={`Review comments of ${label}`}>
    <header class="hl-modal-head">
      <span><Icon name="message-square" size={14} /> Review comments · {label}</span>
      <IconButton icon="x" label="Close" onclick={onClose} />
    </header>
    <div class="hl-modal-body pcm-body">
      {#if items.length === 0}
        <p class="ws-faint small">No comments.</p>
      {/if}
      {#each groups as group (group.key)}
        {#if group.list.length}
          <section>
            <h4 class="pcm-h">{group.title} <span class="ws-faint">({group.list.length}) · {group.hint}</span></h4>
            {#each group.list as item (item.id)}
              <article class="pcm-item" class:dim={group.key === 'resolved'}>
                <div class="pcm-meta">
                  <code>{where(item)}</code>
                  {#if item.outdated}<Chip>outdated</Chip>{/if}
                  {#if item.handledBy && !item.resolved}<Chip tone="ok">{HANDLED_LABELS[item.handledBy]}</Chip>{/if}
                  <span class="grow"></span>
                  {#if item.url}<button type="button" class="pcm-link" onclick={() => void openExternal(item.url!)}>GitHub</button>{/if}
                </div>
                {#if item.diffHunk}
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
              </article>
            {/each}
          </section>
        {/if}
      {/each}
    </div>
  </div>
</div>

<style>
  .pcm { width: min(760px, 94vw); max-height: 86vh; display: flex; flex-direction: column; }
  .pcm-body { overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }
  .pcm-h { margin: 0 0 6px; font-size: 12.5px; }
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
</style>
