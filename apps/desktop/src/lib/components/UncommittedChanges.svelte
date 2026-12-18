<script lang="ts">
import type { UncommittedFile } from '@howlness/protocol';
import { api } from '../api';
import { highlightDiff, MARK_WORD, parsePatch } from '../fileDiff';
import { FILE_KIND_COLORS, fileKind } from '../fileTypes';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Icon from './Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Spinner from './Spinner.svelte';

/**
 * The uncommitted files of one checkout, each opening into its diff against HEAD. Lists refresh on their own
 * (and when `signal` changes) without clearing what is on screen; only a file whose numbers changed re-reads.
 * A file's own discard (and "Discard all") throws the changes away for good, so each asks first in a dialog.
 */
let {
  scopeId,
  checkout,
  signal,
  name = '',
  onChanged,
}: {
  scopeId: string;
  /** The checkout key of the git routes: `clone`, a session id or `dir:<folder>`. */
  checkout: string;
  /** Anything that changes when the checkout's git state does (the parent's status poll). */
  signal: string;
  /** What the checkout is called in the discard dialog (the repo's display name). */
  name?: string;
  /** Asks the parent to read the checkout's state again (the counts and Next above this list). */
  onChanged?: () => Promise<void> | void;
} = $props();

interface Loaded { sig: string; status: string; patch: string }

const POLL_MS = 15_000;
const CONTEXT_LIMIT = 400;
let files = $state<UncommittedFile[] | null>(null);
let error = $state<string | null>(null);
let open = $state<Record<string, boolean>>({});
let diffs = $state<Record<string, Loaded>>({});
let failed = $state<Record<string, string>>({});
let folded = $state(false);
let showAll = $state<Record<string, boolean>>({});
/** The discard confirmation on screen: one file, or the whole checkout. Nothing goes until its danger button is pressed. */
let confirm = $state<{ kind: 'file'; file: UncommittedFile } | { kind: 'all' } | null>(null);
let discarding = $state(false);
let confirmEl = $state<HTMLElement | null>(null);

const base = $derived(`/api/scopes/${encodeURIComponent(scopeId)}/git`);
const key = $derived(`${scopeId}|${checkout}`);
const sigOf = (file: UncommittedFile) => `${file.status}${file.staged ? 's' : ''}${file.added}/${file.removed}`;
const totals = $derived((files ?? []).reduce((sum, file) => ({ added: sum.added + (file.added ?? 0), removed: sum.removed + (file.removed ?? 0) }), { added: 0, removed: 0 }));

async function loadFiles(isCurrent: () => boolean) {
  try {
    const data = await api.get<{ files: UncommittedFile[] }>(`${base}/files?checkout=${encodeURIComponent(checkout)}`);
    if (!isCurrent()) return;
    if (JSON.stringify(data.files) !== JSON.stringify(files)) files = data.files;
    error = null;
    for (const file of data.files) if (open[file.path] && diffs[file.path]?.sig !== sigOf(file)) void loadDiff(file, isCurrent);
  } catch (cause) {
    if (isCurrent()) error = cause instanceof Error ? cause.message : String(cause);
  }
}

async function loadDiff(file: UncommittedFile, isCurrent: () => boolean = () => true) {
  const sig = sigOf(file);
  try {
    const data = await api.get<{ status: string; patch: string }>(`${base}/file-diff?checkout=${encodeURIComponent(checkout)}&path=${encodeURIComponent(file.path)}`);
    if (!isCurrent()) return;
    diffs[file.path] = { sig, status: data.status, patch: data.patch };
    delete failed[file.path];
  } catch (cause) {
    if (isCurrent()) failed[file.path] = cause instanceof Error ? cause.message : String(cause);
  }
}

$effect(() => {
  key;
  signal;
  let live = true;
  void loadFiles(() => live);
  return () => { live = false; };
});

$effect(() => {
  key;
  let live = true;
  const timer = setInterval(() => { if (!document.hidden && store.tab === 'workspace') void loadFiles(() => live); }, POLL_MS);
  return () => { live = false; clearInterval(timer); };
});

// A different checkout starts from a clean slate.
let shownKey = '';
$effect(() => {
  if (key === shownKey) return;
  shownKey = key;
  files = null;
  open = {};
  diffs = {};
  failed = {};
  showAll = {};
});

function toggle(file: UncommittedFile) {
  open[file.path] = !open[file.path];
  if (open[file.path] && diffs[file.path]?.sig !== sigOf(file)) void loadDiff(file);
}

function setAll(on: boolean) {
  for (const file of files ?? []) {
    open[file.path] = on;
    if (on && diffs[file.path]?.sig !== sigOf(file)) void loadDiff(file);
  }
}

const split = (path: string) => {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return { dir: cut >= 0 ? path.slice(0, cut + 1) : '', name: cut >= 0 ? path.slice(cut + 1) : path };
};
const anyOpen = $derived((files ?? []).some((file) => open[file.path]));

/** Cancel has focus when the confirmation opens, so Enter never discards by accident. */
$effect(() => {
  if (confirm) confirmEl?.querySelector<HTMLElement>('[data-cancel]')?.focus();
});

async function discard(): Promise<void> {
  const target = confirm;
  if (!target || discarding) return;
  discarding = true;
  try {
    await api.post(`${base}/discard`, target.kind === 'file' ? { checkout, path: target.file.path } : { checkout });
    confirm = null;
    open = {};
    diffs = {};
    failed = {};
    await loadFiles(() => true);
    await onChanged?.();
  } catch (cause) {
    store.toast('error', cause instanceof Error ? cause.message : String(cause));
  } finally {
    discarding = false;
  }
}

/** Takes the reader to the file in the Files tab of the repo's own folder. */
async function openInFiles(path: string) {
  if (store.scopeId !== scopeId) await store.selectScope(scopeId);
  store.pendingFile = { path, from: null, to: null };
  store.scopeView = 'artifacts';
}
</script>

{#if error}
  <div class="banner banner-error small">{error}</div>
{:else if files && files.length > 0}
  <section class="ucs" aria-label="Uncommitted changes">
    <header class="ucs-head">
      <button type="button" class="ucs-title" aria-expanded={!folded} onclick={() => (folded = !folded)}>
        <Icon name={folded ? 'chevron-right' : 'chevron-down'} size={12} />
        <span>Uncommitted changes</span>
        <span class="ucs-count">{files.length}</span>
        <span class="ucs-plus">+{totals.added}</span><span class="ucs-minus">−{totals.removed}</span>
      </button>
      {#if !folded}
        <button type="button" class="ucs-link" onclick={() => setAll(!anyOpen)}>{anyOpen ? 'Collapse all' : 'Expand all'}</button>
        <!-- Destructive and set apart from the fold link, quiet at rest: it asks before anything is lost. -->
        <Button size="sm" variant="ghost" quiet icon="undo" title="Throw away every uncommitted change of this checkout" onclick={() => (confirm = { kind: 'all' })}>Discard all</Button>
      {/if}
    </header>
    {#if !folded}
      <ul class="ucs-list">
        {#each files as file (file.path)}
          {@const parts = split(file.path)}
          <li class="ucs-item" style={`--ft:${FILE_KIND_COLORS[fileKind(file.path)]}`} data-status={file.status}>
            <div class="ucs-line-head">
            <button type="button" class="ucs-row" aria-expanded={!!open[file.path]} onclick={() => toggle(file)} title={file.path}>
              <Icon name={open[file.path] ? 'chevron-down' : 'chevron-right'} size={12} />
              <span class={`ucs-mark ucs-mark-${file.status}`} title={`${MARK_WORD[file.status]}${file.untracked ? ' (not tracked yet)' : file.staged ? ' (staged)' : ''}`}>{file.untracked ? 'U' : file.status}</span>
              <span class="ucs-icon"><Icon name={fileKind(file.path) === 'other' ? 'file-text' : 'file-code'} size={12} /></span>
              <span class="ucs-path"><span class="ucs-dir">{parts.dir}</span><span class="ucs-name">{parts.name}</span></span>
              <span class="ucs-nums">
                {#if file.added === null}<span class="ucs-faint">binary</span>
                {:else}<span class="ucs-plus">+{file.added}</span><span class="ucs-minus">−{file.removed}</span>{/if}
              </span>
            </button>
            <IconButton icon="files" size="sm" label={file.status === 'D' ? 'This file is deleted' : 'Open this file in the Files tab'}
              disabled={file.status === 'D'} onclick={() => void openInFiles(file.path)} />
            <IconButton icon="undo" size="sm" label={`Discard changes in ${file.path}`}
              title="Throw away the uncommitted changes of this file" onclick={() => (confirm = { kind: 'file', file })} />
            </div>
            {#if open[file.path]}
              {@const loaded = diffs[file.path]}
              {#if failed[file.path] && !loaded}
                <p class="ucs-note ucs-err">{failed[file.path]}</p>
              {:else if !loaded}
                <p class="ucs-note"><Spinner size={11} /> Reading the diff…</p>
              {:else if file.added === null || /^Binary files /m.test(loaded.patch)}
                <p class="ucs-note">Binary file: no text diff to show.</p>
              {:else if !loaded.patch.trim()}
                <p class="ucs-note">{loaded.status === 'unchanged' ? 'No changes left in this file.' : 'Empty file.'}</p>
              {:else}
                {@const all = parsePatch(loaded.patch)}
                {@const rows = showAll[file.path] ? all : all.slice(0, CONTEXT_LIMIT)}
                {@const html = highlightDiff(rows, file.path)}
                <div class="hl-diff hl-syntax ucs-diff">
                  {#each rows as row, index (index)}
                    <div class="hl-diff-line ucs-line hl-diff-{row.kind === 'note' ? 'ctx' : row.kind}">
                      <span class="ucs-ln">{row.oldLine ?? ''}</span><span class="ucs-ln">{row.newLine ?? ''}</span>
                      <span class="ucs-sign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}</span>
                      <span class="ucs-text">{#if row.kind === 'hunk' || row.kind === 'note'}{row.text}{:else}{@html html[index]}{/if}</span>
                    </div>
                  {/each}
                </div>
                {#if all.length > rows.length}
                  <button type="button" class="ucs-link ucs-more" onclick={() => (showAll[file.path] = true)}>{`Show all ${all.length} lines`}</button>
                {/if}
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<svelte:window onkeydown={(event) => { if (event.key === 'Escape' && confirm && !discarding) confirm = null; }} />

{#if confirm}
  <div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget && !discarding) confirm = null; }}>
    <div class="hl-modal ucs-confirm" role="alertdialog" aria-modal="true" tabindex="-1" bind:this={confirmEl}
      aria-label={confirm.kind === 'file' ? 'Discard the changes in this file' : 'Discard all uncommitted changes'}>
      <header class="hl-modal-head">
        <span><Icon name="undo" size={14} /> {confirm.kind === 'file' ? 'Discard the changes in this file?' : 'Discard all uncommitted changes?'}</span>
        <IconButton icon="x" label="Cancel" disabled={discarding} onclick={() => (confirm = null)} />
      </header>
      <div class="hl-modal-body">
        {#if confirm.kind === 'file'}
          <p class="ucs-confirm-text small">
            Discard the uncommitted changes in <code>{confirm.file.path}</code>? They are lost for good.
          </p>
        {:else if files}
          <p class="ucs-confirm-text small">
            Discard the uncommitted changes in <strong>{name || 'this checkout'}</strong>: {files.length} {files.length === 1 ? 'file' : 'files'}
            (<span class="ucs-plus">+{totals.added}</span> <span class="ucs-minus">−{totals.removed}</span>). They are lost for good.
          </p>
        {/if}
        <div class="ucs-confirm-foot">
          <Button data-cancel disabled={discarding} onclick={() => (confirm = null)}>Cancel</Button>
          <Button variant="danger" icon="undo" busy={discarding} disabled={discarding} onclick={() => void discard()}>
            {confirm.kind === 'file' ? 'Discard changes' : 'Discard all'}
          </Button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .ucs { border: 1px solid var(--border); background: var(--surface, transparent); min-width: 0; }
  .ucs-head { display: flex; align-items: center; gap: 8px; padding: 4px 8px; border-bottom: 1px solid var(--border); }
  .ucs-title { display: inline-flex; align-items: center; gap: 6px; flex: 1; min-width: 0; background: none; border: 0; color: var(--text); font: inherit; font-size: 12px; cursor: pointer; padding: 2px 0; text-align: left; }
  .ucs-count { color: var(--muted); }
  .ucs-plus { color: var(--ok); }
  .ucs-minus { color: color-mix(in srgb, var(--error) 65%, var(--text)); margin-left: 4px; }
  .ucs-faint { color: var(--faint); }
  .ucs-link { background: none; border: 0; color: var(--muted); font: inherit; font-size: 11.5px; cursor: pointer; text-decoration: underline; padding: 0; }
  .ucs-link:hover { color: var(--text); }
  .ucs-more { display: block; margin: 4px 8px; }
  .ucs-list { list-style: none; margin: 0; padding: 0; }
  .ucs-item + .ucs-item { border-top: 1px solid var(--border); }
  .ucs-line-head { display: flex; align-items: center; padding-right: 6px; }
  .ucs-row { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; width: 100%; background: none; border: 0; color: var(--text); font: inherit; font-size: 12px; padding: 4px 8px; cursor: pointer; text-align: left; }
  .ucs-row:hover { background: color-mix(in srgb, var(--text) 6%, transparent); }
  .ucs-mark { flex: none; width: 16px; text-align: center; font-size: 10.5px; font-weight: 600; border: 1px solid currentColor; line-height: 14px; }
  .ucs-mark-M { color: var(--warn); }
  .ucs-mark-A { color: var(--ok); }
  .ucs-mark-D { color: color-mix(in srgb, var(--error) 65%, var(--text)); }
  .ucs-path { display: flex; flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-align: left; }
  .ucs-dir { flex: 0 10 auto; overflow: hidden; text-overflow: ellipsis; color: var(--faint); }
  .ucs-name { flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; color: color-mix(in srgb, var(--ft) 38%, var(--text)); }
  .ucs-icon { display: inline-flex; color: var(--ft); }
  .ucs-item[data-status='M'] .ucs-path { color: var(--warn); }
  .ucs-item[data-status='A'] .ucs-path { color: var(--ok); }
  .ucs-item[data-status='D'] .ucs-path { color: color-mix(in srgb, var(--error) 65%, var(--text)); text-decoration: line-through; }
  .ucs-item:is([data-status='M'], [data-status='A'], [data-status='D']) :is(.ucs-name, .ucs-dir) { color: inherit; }
  .ucs-nums { flex: none; font-size: 11.5px; }
  .ucs-note { margin: 0; padding: 6px 10px 8px 30px; color: var(--muted); font-size: 11.5px; }
  .ucs-err { color: var(--error); }
  .ucs-diff { max-height: 420px; overflow: auto; font-size: 11px; border-top: 1px solid var(--border); }
  .ucs-line { display: flex; width: max-content; min-width: 100%; padding: 0 6px 0 0; }
  .ucs-ln { flex: none; width: 4ch; padding: 0 4px; text-align: right; color: var(--faint); user-select: none; }
  .ucs-sign { flex: none; width: 2ch; text-align: center; color: var(--faint); user-select: none; }
  .ucs-line.hl-diff-add .ucs-sign { color: var(--ok); }
  .ucs-line.hl-diff-del .ucs-sign { color: var(--error); }
  .ucs-line.hl-diff-add, .ucs-line.hl-diff-del { color: var(--text); }
  .ucs-text { white-space: pre; }
  .ucs-confirm { width: min(480px, 92vw); }
  .ucs-confirm-text { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
  .ucs-confirm-text code { font: inherit; font-family: var(--mono); color: var(--accent); }
  .ucs-confirm-foot { display: flex; justify-content: flex-end; gap: 8px; }
</style>
