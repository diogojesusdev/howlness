<script lang="ts">
import type { GitFileChange } from '@howlness/protocol';
import { api } from '../api';
import { isConflict } from '../editing';
import { SNIPPET_LIMIT, fileQuote, findLines, lineRange, linesQuote } from '../fileQuote';
import { readSize, writeSize } from '../layout';
import { MAX_QUOTES, store } from '../store.svelte';
import OpenSpecStore, { type StoreSection } from '../openspec/OpenSpecStore.svelte';
import CodeEditor from './CodeEditor.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import Spinner from './Spinner.svelte';

let { scopeId, change = null, isOpenspec = false, onOpenChange }: { scopeId: string; change?: string | null; isOpenspec?: boolean; onOpenChange?: (id: string) => void } = $props();

/** OpenSpec folders: the tree shows what the open change and the branch touched, plus the root files. */
type Mark = 'M' | 'A' | 'D';
let branch = $state<{ base: string | null; files: Array<{ path: string; status: Mark }> }>({ base: null, files: [] });
let changeFiles = $state<Entry[]>([]);
/** The old OpenSpec artifacts tab's Validate / Settings / Memory, shown in the main pane. */
let toolsOpen = $state(false);
let toolsSection = $state<StoreSection>('validate');

async function loadRelated(): Promise<void> {
  if (!isOpenspec) {
    branch = { base: null, files: [] };
    changeFiles = [];
    return;
  }
  const id = scopeId;
  const [diffed, listed] = await Promise.all([
    api.get<typeof branch>(`/api/scopes/${encodeURIComponent(id)}/branch-changes`).catch(() => ({ base: null, files: [] })),
    change
      ? api.get<{ entries: Entry[] }>(`/api/scopes/${encodeURIComponent(id)}/files?path=${encodeURIComponent(`openspec/changes/${change}`)}&depth=6`).then((data) => data.entries).catch(() => [])
      : Promise.resolve([]),
  ]);
  if (id !== scopeId) return;
  branch = diffed;
  changeFiles = listed;
}

$effect(() => {
  void scopeId; void change; void isOpenspec;
  void loadRelated();
});

/** Folders the user folded in the related tree (all start open). */
let folded = $state<Record<string, boolean>>({});

const relatedRows = $derived.by<Row[]>(() => {
  const files = new Map<string, { size: number; mark?: Mark }>();
  for (const entry of rootEntries) if (!entry.dir) files.set(entry.path, { size: entry.size });
  for (const entry of changeFiles) if (!entry.dir) files.set(entry.path, { size: entry.size });
  for (const file of branch.files) files.set(file.path, { size: files.get(file.path)?.size ?? 0, mark: file.status });
  const touchedDirs = new Set<string>();
  for (const [path, info] of files) {
    if (!info.mark) continue;
    const parts = path.split('/');
    for (let n = 1; n < parts.length; n++) touchedDirs.add(parts.slice(0, n).join('/'));
  }
  interface Node { name: string; path: string; dir: boolean; size: number; mark?: Mark; kids: Map<string, Node> }
  const top: Node = { name: '', path: '', dir: true, size: 0, kids: new Map() };
  for (const [path, info] of files) {
    let at = top;
    const parts = path.split('/');
    parts.forEach((name, index) => {
      const here = parts.slice(0, index + 1).join('/');
      const last = index === parts.length - 1;
      let node = at.kids.get(name);
      if (!node) {
        node = { name, path: here, dir: !last, size: last ? info.size : 0, mark: last ? info.mark : undefined, kids: new Map() };
        at.kids.set(name, node);
      }
      at = node;
    });
  }
  const out: Row[] = [];
  const walk = (node: Node, depth: number) => {
    const kids = [...node.kids.values()].sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    for (const kid of kids) {
      out.push({ entry: { path: kid.path, name: kid.name, dir: kid.dir, size: kid.size }, depth, matched: false, related: true, mark: kid.mark, touched: kid.dir && touchedDirs.has(kid.path) });
      if (kid.dir && !folded[kid.path]) walk(kid, depth + 1);
    }
  };
  walk(top, 0);
  return out;
});


/** Width of the file rail and height of the terminal, as last dragged. */
let splitWidth = $state(readSize('artifacts', 300, 200, 520));
let termHeight = $state(readSize('terminal', 180, 80, 520));

interface Entry {
  path: string;
  name: string;
  dir: boolean;
  size: number;
}

interface Row {
  entry: Entry;
  depth: number;
  /** Matched by the filter: the row shows the name with its folder dimmed behind it. */
  matched: boolean;
  /** A row of the OpenSpec related tree: folders fold in place, files carry a mark against the branch base. */
  related?: boolean;
  mark?: 'M' | 'A' | 'D';
  touched?: boolean;
}

/** Top-level entries. Children are fetched one folder at a time, on expand. */
let rootEntries = $state<Entry[]>([]);
let children = $state<Record<string, Entry[]>>({});
let loadingDirs = $state<Record<string, boolean>>({});
let changes = $state<GitFileChange[]>([]);
let matches = $state<Entry[]>([]);
let searching = $state(false);
let selected = $state<string | null>(null);
let content = $state('');
let original = $state('');
let binary = $state(false);
/** The file was too big to read whole: saving it from here would cut it, so it is read-only. */
let truncated = $state(false);
/** The version of the file on disk the edit started from; a save quoting a stale one is refused (409). */
let etag = $state('');
/** A save was refused because the file changed on disk since it was opened. */
let conflict = $state<string | null>(null);
let loading = $state(false);
let saving = $state(false);
/** The file whose content is on its way: opening a big file is not instant. */
let opening = $state<string | null>(null);
let preview = $state(true);
let filter = $state('');
/** Which folders are open. Empty on purpose: the tree starts fully collapsed. */
let expanded = $state<Record<string, boolean>>({});

/** The changes list folds away; the choice is kept. */
let changesOpen = $state(localStorage.getItem('howlness.artifacts.changes') !== 'closed');
/** Lines selected in the open file, from the editor or the rendered preview. */
let picked = $state<{ start: number; end: number } | null>(null);
/** Text selected in the preview that could not be placed on lines (the rendering changed it). */
let pickedText = $state('');
let editor = $state<HTMLTextAreaElement | null>(null);
let previewBox = $state<HTMLDivElement | null>(null);

let termOpen = $state(false);
let termOutput = $state('');
let termRunning = $state(false);
let termInput = $state('');
let termHistory = $state<string[]>([]);
let termHistoryIndex = $state(0);
let termOut = $state<HTMLDivElement | null>(null);
let termAbort: AbortController | null = null;

const dirty = $derived(content !== original);
/** The session "Add to prompt" feeds: the one open for this repo or folder, or the new-session draft. */
const target = $derived(store.activeSession?.title || (store.draft ? 'the new session' : null));
const scope = $derived(store.activeScope);

const rows = $derived.by<Row[]>(() => {
  if (filter.trim()) return matches.map((entry) => ({ entry, depth: 0, matched: true }));
  if (isOpenspec) return relatedRows;
  // Hidden folders are tool state (.git, .worktrees, .tmp-*); hidden files (.env,
  // .gitignore) still show, and .github is worth browsing.
  const visible = (list: Entry[]): Entry[] => list.filter((entry) => !(entry.dir && entry.name.startsWith('.') && entry.name !== '.github'));
  const visibleRows: Row[] = [];
  const walk = (list: Entry[], depth: number) => {
    for (const entry of list) {
      visibleRows.push({ entry, depth, matched: false });
      if (entry.dir && expanded[entry.path]) walk(visible(children[entry.path] ?? []), depth + 1);
    }
  };
  walk(visible(rootEntries), 0);
  return visibleRows;
});

async function loadChildren(path: string): Promise<void> {
  loadingDirs[path] = true;
  try {
    const data = await api.get<{ entries: Entry[] }>(`/api/scopes/${scopeId}/files?path=${encodeURIComponent(path)}&depth=0`);
    children[path] = data.entries;
  } catch (error) {
    expanded[path] = false;
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    loadingDirs[path] = false;
  }
}

async function loadChanges(): Promise<void> {
  try {
    const changed = await api.get<{ changes: GitFileChange[] }>(`/api/scopes/${scopeId}/changes`);
    changes = changed.changes;
  } catch {
    changes = [];
  }
}

async function load(): Promise<void> {
  if (!scopeId) return;
  loading = true;
  try {
    const tree = await api.get<{ entries: Entry[] }>(`/api/scopes/${scopeId}/files?depth=0`);
    rootEntries = tree.entries;
    children = {};
    const open = Object.keys(expanded).filter((path) => expanded[path]);
    await Promise.all(open.map((path) => loadChildren(path)));
    await loadChanges();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    loading = false;
  }
}

async function toggleDir(entry: Entry): Promise<void> {
  if (!entry.dir) return;
  if (expanded[entry.path]) {
    expanded[entry.path] = false;
    return;
  }
  expanded[entry.path] = true;
  if (!children[entry.path]) await loadChildren(entry.path);
}

/** From a filter result, land on the folder in the tree: clear the filter and open its ancestors. */
async function revealDir(entry: Entry): Promise<void> {
  filter = '';
  let prefix = '';
  const chain: string[] = [];
  for (const part of entry.path.split('/')) {
    prefix = prefix ? `${prefix}/${part}` : part;
    chain.push(prefix);
  }
  for (const path of chain) {
    expanded[path] = true;
    if (!children[path]) await loadChildren(path);
  }
}

async function open(path: string, keepView = false) {
  if (dirty && !keepView && !window.confirm('Discard your unsaved changes?')) return;
  opening = path;
  toolsOpen = false;
  try {
    const data = await api.get<{ content: string; truncated: boolean; binary: boolean; etag?: string }>(`/api/scopes/${scopeId}/file?path=${encodeURIComponent(path)}`);
    const same = selected === path;
    selected = path;
    picked = null;
    pickedText = '';
    binary = data.binary;
    truncated = data.truncated;
    etag = data.etag ?? '';
    conflict = null;
    content = data.binary ? '' : data.content;
    original = content;
    if (!(keepView && same)) preview = /\.(md|markdown)$/i.test(path);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    opening = null;
  }
}

$effect(() => {
  const wanted = store.pendingFile;
  if (!wanted) return;
  store.pendingFile = null;
  void open(wanted.path).then(() => {
    if (selected === wanted.path && wanted.from) picked = { start: wanted.from, end: wanted.to ?? wanted.from };
  });
});

function toggleChanges(): void {
  changesOpen = !changesOpen;
  localStorage.setItem('howlness.artifacts.changes', changesOpen ? 'open' : 'closed');
}

/** `src/lib/a.ts` → name `a.ts`, folder `src/lib`. */
function splitPath(path: string): { name: string; dir: string } {
  const cut = path.lastIndexOf('/');
  return cut < 0 ? { name: path, dir: '' } : { name: path.slice(cut + 1), dir: path.slice(0, cut) };
}

/** Git's porcelain status as one letter: M, A, D, R, C, U (untracked). */
function statusLetter(status: string): string {
  const code = status.trim();
  if (code === '??') return 'U';
  return (code.replace(/\s/g, '')[0] ?? '?').toUpperCase();
}

function addQuote(quote: string, what: string): void {
  if (!store.addQuote(quote, SNIPPET_LIMIT + 400)) {
    store.toast('error', `The prompt already carries ${MAX_QUOTES} items: send or remove some first.`);
    return;
  }
  store.toast('info', target ? `Added ${what} to the prompt of “${target}”` : `Added ${what}: it goes with the next message you send`);
}

function addFile(path: string): void {
  addQuote(fileQuote(path), path);
}

function addPicked(): void {
  if (!selected) return;
  if (picked) {
    const range = picked.start === picked.end ? `line ${picked.start}` : `lines ${picked.start}–${picked.end}`;
    addQuote(linesQuote(selected, content, picked.start, picked.end), `${splitPath(selected).name}, ${range}`);
  } else if (pickedText) {
    addQuote(`${fileQuote(selected)}, this passage:\n${pickedText}`, `a passage of ${splitPath(selected).name}`);
  }
  picked = null;
  pickedText = '';
}

/** The editor's selection, as lines. */
function readEditorSelection(): void {
  const node = editor;
  if (!node || node.selectionStart === node.selectionEnd) {
    picked = null;
    return;
  }
  picked = lineRange(node.value, node.selectionStart, node.selectionEnd);
  pickedText = '';
}

/** The preview's selection, placed on the source's lines when it can be. */
function readPreviewSelection(): void {
  const box = previewBox;
  const selection = window.getSelection();
  const text = selection?.toString().trim() ?? '';
  if (!box || !selection || !text || !selection.anchorNode || !box.contains(selection.anchorNode)) {
    picked = null;
    pickedText = '';
    return;
  }
  picked = findLines(content, text);
  pickedText = picked ? '' : text;
}

async function save(force = false) {
  if (!selected || binary || truncated || saving || (!force && !dirty)) return;
  saving = true;
  try {
    const result = await api.put<{ etag?: string }>(`/api/scopes/${scopeId}/file`, { path: selected, content, etag, force });
    original = content;
    etag = result.etag ?? '';
    conflict = null;
    store.toast('info', 'Saved');
    await loadChanges();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isConflict(message)) conflict = message;
    else store.toast('error', message);
  } finally {
    saving = false;
  }
}

function appendTerm(text: string): void {
  if (!text) return;
  termOutput += text;
  if (termOutput.length > 300_000) termOutput = termOutput.slice(-200_000);
}

async function runTerm(): Promise<void> {
  const command = termInput.trim();
  if (!command || termRunning || !scopeId) return;
  termOpen = true;
  termRunning = true;
  appendTerm(`${termOutput && !termOutput.endsWith('\n') ? '\n' : ''}$ ${command}\n`);
  termInput = '';
  termHistory = [...termHistory, command].slice(-50);
  termHistoryIndex = termHistory.length;
  const controller = new AbortController();
  termAbort = controller;
  try {
    await api.runScopeCommand(scopeId, command, appendTerm, controller.signal);
  } catch (error) {
    if (termAbort !== controller) return;
    if (controller.signal.aborted) appendTerm('\n[stopped]\n');
    else appendTerm(`\n[error] ${error instanceof Error ? error.message : String(error)}\n`);
  } finally {
    if (termAbort === controller) {
      termRunning = false;
      termAbort = null;
    }
  }
}

function stopTerm(): void {
  termAbort?.abort();
}

function clearTerm(): void {
  termOutput = '';
}

function onTermKey(event: KeyboardEvent): void {
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (!termHistory.length) return;
    termHistoryIndex = Math.max(0, termHistoryIndex - 1);
    termInput = termHistory[termHistoryIndex] ?? '';
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (!termHistory.length) return;
    termHistoryIndex = Math.min(termHistory.length, termHistoryIndex + 1);
    termInput = termHistoryIndex >= termHistory.length ? '' : termHistory[termHistoryIndex] ?? '';
  }
}

let searchSeq = 0;
$effect(() => {
  const query = filter.trim();
  if (!query) {
    matches = [];
    searching = false;
    return;
  }
  const seq = ++searchSeq;
  searching = true;
  const timer = setTimeout(() => {
    void (async () => {
      try {
        const data = await api.get<{ entries: Entry[] }>(`/api/scopes/${scopeId}/files?q=${encodeURIComponent(query)}`);
        if (seq === searchSeq) matches = data.entries;
      } catch (error) {
        if (seq === searchSeq) store.toast('error', error instanceof Error ? error.message : String(error));
      } finally {
        if (seq === searchSeq) searching = false;
      }
    })();
  }, 220);
  return () => clearTimeout(timer);
});

$effect(() => {
  // The preview's selection is the document's: follow it while the preview is showing.
  if (!preview || !selected) return;
  const onChange = () => readPreviewSelection();
  document.addEventListener('selectionchange', onChange);
  return () => document.removeEventListener('selectionchange', onChange);
});

$effect(() => {
  // Switching between preview and editor drops the old selection.
  void preview;
  picked = null;
  pickedText = '';
});

$effect(() => {
  void termOutput;
  const node = termOut;
  if (node) node.scrollTop = node.scrollHeight;
});

$effect(() => {
  void scopeId;
  selected = null;
  content = '';
  original = '';
  filter = '';
  expanded = {};
  children = {};
  matches = [];
  termAbort?.abort();
  termAbort = null;
  termRunning = false;
  termOpen = false;
  termOutput = '';
  void load();
});
</script>

<div class="hl-artifacts">
  <div class="hl-split" style={`--split-rail:${splitWidth}px`}>
    <div class="hl-split-rail">
      <div class="hl-rail-head">
        <span class="hl-git-name">Files</span>
        <span class="grow"></span>
        {#if store.quotes.length > 0}
          <button type="button" class="hl-chip hl-in-prompt" title={target ? `Go to “${target}” to send them` : 'Go to the session to send them'}
            onclick={() => (store.scopeView = 'sessions')}>
            <Icon name="message-square-plus" size={11} />In prompt · {store.quotes.length}
          </button>
        {/if}
        <button type="button" class="ws-btn-tiny ws-btn-icon" class:is-busy={loading} title="Reload the file tree" aria-label="Reload the file tree" disabled={loading} onclick={() => { void load(); void loadRelated(); }}>
          {#if loading}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={13} />{/if}
        </button>
      </div>
      <div class="hl-filter">
        <Icon name="search" size={12} />
        <input bind:value={filter} placeholder="Filter files…" aria-label="Filter files by name or path" spellcheck="false" autocomplete="off" />
        {#if searching}<Spinner size={11} />{:else if filter}
          <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Clear the filter" onclick={() => (filter = '')}>
            <Icon name="x" size={12} />
          </button>
        {/if}
      </div>
      {#if isOpenspec}
        <button type="button" class="hl-pin-tools" class:on={toolsOpen} title="Validate, OpenSpec settings and memory" onclick={() => (toolsOpen = !toolsOpen)}>
          <Icon name="list-checks" size={12} />Validate · Settings · Memory
        </button>
        {#if branch.base}<p class="hl-base" title="Marks compare the working tree with the merge-base of this branch and its default branch">vs <code>{branch.base}</code></p>{/if}
      {/if}
      {#if changes.length > 0 && !isOpenspec}
        <section class="hl-changes" aria-label="Changed files">
          <button type="button" class="hl-changes-head" aria-expanded={changesOpen} onclick={toggleChanges}>
            <Icon name={changesOpen ? 'chevron-down' : 'chevron-right'} size={12} />
            <span>Changes</span>
            <span class="hl-changes-count">{changes.length}</span>
          </button>
          {#if changesOpen}
            <div class="hl-changes-list">
              {#each changes as change (change.path)}
                {@const part = splitPath(change.path)}
                {@const letter = statusLetter(change.status)}
                <div class="hl-item">
                  <button type="button" class="hl-change-row" class:on={selected === change.path} title={`${change.path} · ${change.status.trim()}`}
                    onclick={() => open(change.path)} disabled={opening !== null}>
                    {#if opening === change.path}<Spinner size={11} />{/if}
                    <span class="hl-change-name">{part.name}</span>
                    <span class="hl-change-dir">{part.dir}</span>
                    <span class={`hl-change-status s-${letter}`}>{letter}</span>
                  </button>
                  {#if letter !== 'D'}
                    <button type="button" class="hl-add" title={`Add ${change.path} to the prompt`} aria-label={`Add ${change.path} to the prompt`}
                      onclick={() => addFile(change.path)}>
                      <Icon name="message-square-plus" size={12} />
                    </button>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        </section>
      {/if}
      <div class="hl-scroll">
        {#if loading && rootEntries.length === 0}
          <p class="ws-faint small hl-artifacts-loading"><Spinner size={11} /> loading the folder…</p>
        {/if}
        {#if rows.length > 0}
          <div class="hl-tree">
            {#each rows as row (row.entry.path)}
              <div class="hl-item">
              <button type="button" class="hl-tree-row" class:is-dir={row.entry.dir} class:on={selected === row.entry.path}
                class:m-M={row.mark === 'M'} class:m-A={row.mark === 'A'} class:m-D={row.mark === 'D'}
                style={`--depth:${row.depth}`} disabled={opening !== null || row.mark === 'D'}
                title={row.mark === 'D' ? `${row.entry.path} · deleted on this branch` : undefined}
                onclick={() => (row.entry.dir ? (row.related ? (folded[row.entry.path] = !folded[row.entry.path]) : row.matched ? void revealDir(row.entry) : void toggleDir(row.entry)) : open(row.entry.path))}>
                {#if row.entry.dir}
                  {@const isOpen = row.related ? !folded[row.entry.path] : expanded[row.entry.path]}
                  <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size={12} class="hl-tree-chevron" />
                  {#if loadingDirs[row.entry.path]}<Spinner size={11} />{:else}<Icon name={isOpen ? 'folder-open' : 'folder'} size={12} />{/if}
                {:else}
                  <span class="hl-tree-chevron"></span>
                  {#if opening === row.entry.path}<Spinner size={11} />{:else}<Icon name="file-text" size={12} />{/if}
                {/if}
                <span class="hl-file-path" title={row.entry.path}>
                  {row.entry.name}{#if row.matched}<span class="hl-tree-dir"> {row.entry.path.slice(0, Math.max(0, row.entry.path.length - row.entry.name.length - 1))}</span>{/if}
                </span>
                {#if row.touched}<span class="hl-tree-touched" title="Holds changes on this branch"></span>{/if}
                {#if row.mark}<span class={`hl-tree-mark k-${row.mark}`} title={row.mark === 'M' ? 'Modified' : row.mark === 'A' ? 'Added' : 'Deleted'}>{row.mark}</span>
                {:else if !row.entry.dir}<span class="hl-tree-size">{row.entry.size > 1024 ? `${Math.round(row.entry.size / 1024)}k` : row.entry.size}</span>{/if}
              </button>
              {#if !row.entry.dir && row.mark !== 'D'}
                <button type="button" class="hl-add" title={`Add ${row.entry.path} to the prompt`} aria-label={`Add ${row.entry.path} to the prompt`}
                  onclick={() => addFile(row.entry.path)}>
                  <Icon name="message-square-plus" size={12} />
                </button>
              {/if}
              </div>
            {/each}
          </div>
        {:else if !loading && !searching}
          <p class="ws-faint small">{filter ? 'No files match that filter.' : 'Nothing to show.'}</p>
        {/if}
      </div>
    </div>
    <ResizeHandle class="hl-split-div" value={splitWidth} min={200} max={520} label="Resize the files panel"
      onchange={(value) => { splitWidth = value; writeSize('artifacts', value); }} />
    <div class="hl-split-main">
      {#if toolsOpen && isOpenspec}
        <OpenSpecStore {scopeId} {change} bind:section={toolsSection} hideSpecs onOpenChange={(id) => onOpenChange?.(id)} />
      {:else if opening}
        <div class="hl-artifacts-loading"><Spinner size={18} /><span>Opening {opening}…</span></div>
      {:else if selected}
        <div class="hl-file-head">
          <span class="hl-git-name" title={selected}>{selected}{#if dirty}<span class="hl-file-dirty"> ● unsaved</span>{/if}</span>
          <div class="hl-row hl-file-actions">
            {#if picked || pickedText}
              <button type="button" class="ws-btn-small hl-add-picked" onmousedown={(event) => event.preventDefault()} onclick={addPicked}
                title={target ? `Add the selection to the prompt of “${target}”` : 'Add the selection to the next message'}>
                <Icon name="quote" size={13} />
                {#if picked}Add {picked.start === picked.end ? `line ${picked.start}` : `lines ${picked.start}–${picked.end}`}{:else}Add selection{/if}
              </button>
            {/if}
            <button type="button" class="ws-btn-small" onclick={() => selected && addFile(selected)}
              title={target ? `Add this file to the prompt of “${target}”` : 'Add this file to the next message'}>
              <Icon name="message-square-plus" size={13} />Add file
            </button>
            {#if !binary}
              <button type="button" class="ws-btn-small" onclick={() => (preview = !preview)} title={preview ? 'Edit the file as text' : 'Show it rendered'}>
                <Icon name={preview ? 'pencil' : 'eye'} size={13} />{preview ? 'Edit' : 'Preview'}
              </button>
            {/if}
            <button type="button" class="ws-btn-small" class:is-busy={saving} disabled={saving || !dirty || binary || truncated} onclick={() => void save()}
              title={truncated ? 'Too large to save from here: only the start of the file was read' : 'Save (Ctrl+S)'}>
              {#if saving}<Spinner size={11} />{:else}<Icon name="save" size={13} />{/if}
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
        {#if conflict}
          <div class="hl-file-conflict" role="alert">
            <span>{conflict}</span>
            <button type="button" class="ws-btn-tiny" onclick={() => selected && void open(selected, true)}>Discard mine and load theirs</button>
            <button type="button" class="ws-btn-tiny" disabled={saving} onclick={() => void save(true)}>Overwrite with mine</button>
          </div>
        {/if}
        {#if truncated && !binary}
          <p class="hl-file-hint">This file is large: only its start is shown, and it cannot be saved from here.</p>
        {/if}
        {#if binary}
          <p class="ws-faint small">Binary file: {selected}</p>
        {:else if preview}
          <div bind:this={previewBox}><Markdown text={content} /></div>
        {:else}
          <CodeEditor class="hl-code" bind:value={content} bind:element={editor} label={`Edit ${selected}`} readonly={truncated}
            onselect={readEditorSelection} onsave={() => void save()} />
          <p class="hl-file-hint">{dirty ? 'Unsaved · Ctrl+S saves. ' : ''}Select lines to add them to the prompt.</p>
        {/if}
      {:else}
        <div class="hl-empty" style="height:auto">
          <div class="hl-empty-card">
            <h2>Files</h2>
            <p>Browse the working folder, read files the agent wrote, or edit one and save it. The agent sees the change on its next turn.</p>
          </div>
        </div>
      {/if}
    </div>
  </div>

  <div class="hl-term" class:open={termOpen} style={`--term-height:${termHeight}px`}>
    {#if termOpen}
      <ResizeHandle orientation="horizontal" invert class="hl-term-handle" value={termHeight} min={80} max={520} label="Resize the terminal"
        onchange={(value) => { termHeight = value; writeSize('terminal', value); }} />
    {/if}
    <div class="hl-term-head">
      <button type="button" class="hl-term-toggle" aria-expanded={termOpen} onclick={() => (termOpen = !termOpen)}>
        <Icon name="terminal" size={13} />
        <span>Terminal</span>
        {#if termRunning}<Spinner size={11} />{/if}
        <span class="grow"></span>
        <Icon name={termOpen ? 'chevron-down' : 'chevron-up'} size={12} />
      </button>
      {#if termOpen && termOutput}
        <button type="button" class="ws-btn-tiny" onclick={clearTerm}>Clear</button>
      {/if}
    </div>
    {#if termOpen}
      <div class="hl-term-body">
        <div class="hl-term-out" bind:this={termOut}>
          {#if termOutput}{termOutput}{:else}<span class="ws-faint">Runs in {scope?.path ?? 'the scope folder'}. Output appears here.</span>{/if}
        </div>
        <form class="hl-term-form" onsubmit={(event) => { event.preventDefault(); void runTerm(); }}>
          <span class="hl-term-prompt">$</span>
          <input class="hl-term-input" bind:value={termInput} onkeydown={onTermKey} placeholder="command" aria-label="Command to run in the scope folder" spellcheck="false" autocomplete="off" disabled={termRunning} />
          {#if termRunning}
            <button type="button" class="ws-btn-small" onclick={stopTerm}><Icon name="square" size={11} />Stop</button>
          {:else}
            <button type="submit" class="ws-btn-small" disabled={!termInput.trim()}><Icon name="play" size={11} />Run</button>
          {/if}
        </form>
      </div>
    {/if}
  </div>
</div>

<style>
  .hl-artifacts { display: grid; grid-template-rows: minmax(0, 1fr) auto; gap: 8px; height: 100%; }
  /* The rail is a column that never scrolls sideways: long paths truncate, the tree scrolls on its own below the changes. */
  .hl-artifacts :global(.hl-split-rail) { display: flex; flex-direction: column; gap: 6px; overflow: hidden; min-width: 0; }
  .hl-artifacts .hl-scroll { flex: 1; min-height: 0; overflow-x: hidden; overflow-y: auto; }
  .hl-rail-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hl-rail-head .grow { flex: 1; }
  .hl-in-prompt { line-height: 16px; padding: 0 6px; color: var(--info); border-color: var(--info); }
  .hl-item { position: relative; min-width: 0; }
  .hl-add {
    position: absolute; top: 50%; right: 3px; transform: translateY(-50%);
    display: none; align-items: center; justify-content: center; width: 22px; height: 20px; padding: 0;
    border: 1px solid var(--border-strong); background: #241f1b; color: var(--muted); cursor: pointer;
  }
  .hl-add:hover { color: var(--primary); border-color: var(--primary); }
  .hl-item:hover .hl-add, .hl-add:focus-visible { display: inline-flex; }
  .hl-changes { flex: none; display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--border); background: #1d1916; }
  .hl-changes-head {
    display: flex; align-items: center; gap: 6px; padding: 4px 6px; border: 0; background: transparent; cursor: pointer;
    color: var(--muted); font: 600 11px var(--mono); text-transform: uppercase; letter-spacing: .06em; text-align: left;
  }
  .hl-changes-head:hover { color: var(--text); }
  .hl-changes-count { margin-left: auto; padding: 0 6px; border: 1px solid var(--border-strong); color: var(--muted); font-size: 10.5px; line-height: 16px; letter-spacing: 0; }
  .hl-changes-list { display: flex; flex-direction: column; max-height: min(30vh, 240px); overflow-x: hidden; overflow-y: auto; padding: 0 0 3px; }
  .hl-change-row {
    display: flex; align-items: baseline; gap: 6px; width: 100%; min-width: 0;
    padding: 3px 8px 3px 22px; border: 1px solid transparent; background: transparent; color: var(--text);
    font: 12px var(--mono); text-align: left; cursor: pointer;
  }
  .hl-change-row:hover { background: var(--surface-hover); }
  .hl-change-row.on { border-color: var(--primary); background: #2a2413; }
  .hl-change-name { flex: none; max-width: 70%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-change-dir { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--faint); font-size: 10.5px; }
  .hl-change-status { flex: none; width: 12px; text-align: center; font: 700 11px var(--mono); color: var(--muted); }
  .hl-change-status.s-M { color: var(--warn); }
  .hl-change-status.s-A, .hl-change-status.s-U { color: var(--ok); }
  .hl-change-status.s-D { color: var(--error); }
  .hl-change-status.s-R, .hl-change-status.s-C { color: var(--info); }
  .hl-pin-tools { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border: 1px solid var(--border); background: #1d1916; color: var(--muted); font: 600 11px var(--mono); cursor: pointer; text-align: left; }
  .hl-pin-tools:hover, .hl-pin-tools.on { color: var(--text); border-color: var(--primary); }
  .hl-base { margin: 0; color: var(--faint); font: 10.5px var(--mono); }
  .hl-tree-row.m-M .hl-file-path { color: var(--warn); }
  .hl-tree-row.m-A .hl-file-path { color: var(--ok); }
  .hl-tree-row.m-D .hl-file-path { color: var(--error); text-decoration: line-through; }
  .hl-tree-row.m-D { cursor: default; }
  .hl-tree-mark { flex: none; width: 14px; text-align: center; font: 700 11px var(--mono); }
  .hl-tree-mark.k-M { color: var(--warn); }
  .hl-tree-mark.k-A { color: var(--ok); }
  .hl-tree-mark.k-D { color: var(--error); }
  .hl-tree-touched { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--warn); opacity: .7; }
  .hl-file-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; min-width: 0; }
  .hl-file-head .hl-git-name { flex: 1; min-width: 0; }
  .hl-file-actions { flex: none; flex-wrap: wrap; justify-content: flex-end; }
  .hl-add-picked { border-color: var(--primary); color: var(--primary); }
  .hl-file-hint { margin: 4px 0 0; color: var(--faint); font: 10.5px var(--mono); }
  .hl-artifacts :global(.hl-code) { height: max(460px, calc(100% - 64px)); }
  .hl-file-conflict {
    display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 8px; padding: 6px 8px;
    border: 1px solid var(--warn); color: var(--warn); font: 12px/1.45 var(--sans);
  }
  .hl-file-dirty { color: var(--warn); }
  .hl-file-conflict span { flex: 1; min-width: 200px; }
  .hl-filter { display: flex; align-items: center; gap: 5px; padding: 0 4px 0 8px; border: 1px solid var(--border); background: rgba(0, 0, 0, 0.25); color: var(--faint); }
  .hl-filter input { flex: 1; min-width: 0; padding: 5px 0; border: 0; background: transparent; font: 12px var(--mono); color: var(--text); }
  .hl-filter input:focus { outline: none; box-shadow: none; background: transparent; }
  .hl-tree { display: flex; flex-direction: column; gap: 1px; padding: 2px 0; }
  .hl-tree-row {
    display: flex; align-items: center; gap: 6px; width: 100%;
    padding: 4px 8px 4px calc(4px + var(--depth) * 13px);
    background: transparent; border: 1px solid transparent; color: var(--text);
    font: 12.5px var(--mono); text-align: left; cursor: pointer;
  }
  .hl-tree-row:hover, .hl-item:hover > .hl-tree-row { background: var(--surface-hover); }
  .hl-tree-row.on { border-color: var(--primary); background: #2a2413; }
  .hl-tree-chevron { flex: none; width: 12px; height: 12px; color: var(--faint); }
  .hl-tree-row .hl-file-path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-tree-dir { color: var(--faint); font-size: 10.5px; }
  .hl-tree-size { flex: none; color: var(--faint); font-size: 10.5px; }
  .hl-term { border: 1px solid var(--border); background: #17140f; }
  :global(.hl-term-handle) { height: 6px; background: transparent; }
  :global(.hl-term-handle:hover), :global(.hl-term-handle:focus-visible) { background: var(--primary); }
  .hl-term-head { display: flex; align-items: center; gap: 6px; padding: 2px 6px; }
  .hl-term-toggle {
    display: flex; align-items: center; gap: 7px; flex: 1;
    background: transparent; border: 0; padding: 4px 2px; cursor: pointer;
    color: var(--muted); font: 600 11px var(--mono); text-transform: uppercase; letter-spacing: .06em;
  }
  .hl-term-toggle:hover { color: var(--text); }
  .hl-term-body { border-top: 1px solid var(--border); }
  .hl-term-out {
    height: min(var(--term-height, 180px), 45vh); min-height: 30px; overflow: auto; padding: 8px 10px;
    white-space: pre-wrap; word-break: break-word; font: 12px/1.5 var(--mono); color: var(--text);
  }
  .hl-term-form { display: flex; align-items: center; gap: 7px; padding: 6px 9px; border-top: 1px solid var(--border); }
  .hl-term-prompt { color: var(--primary); font: 12px var(--mono); }
  .hl-term-input { flex: 1; min-width: 0; padding: 3px 0; border: 0; background: transparent; color: var(--text); font: 12px var(--mono); }
  .hl-term-input:focus { outline: none; box-shadow: none; background: transparent; }
  .hl-artifacts-loading { display: flex; align-items: center; gap: 9px; padding: 10px 4px; color: var(--muted); font: 12.5px var(--sans); }
</style>
