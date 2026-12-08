<script lang="ts">
import type { GitFileChange } from '@howlness/protocol';
import { api } from '../api';
import { readSize, writeSize } from '../layout';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import Spinner from './Spinner.svelte';

let { scopeId }: { scopeId: string } = $props();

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
let loading = $state(false);
let saving = $state(false);
/** The file whose content is on its way: opening a big file is not instant. */
let opening = $state<string | null>(null);
let preview = $state(true);
let filter = $state('');
/** Which folders are open. Empty on purpose: the tree starts fully collapsed. */
let expanded = $state<Record<string, boolean>>({});

let termOpen = $state(false);
let termOutput = $state('');
let termRunning = $state(false);
let termInput = $state('');
let termHistory = $state<string[]>([]);
let termHistoryIndex = $state(0);
let termOut = $state<HTMLDivElement | null>(null);
let termAbort: AbortController | null = null;

const dirty = $derived(content !== original);
const scope = $derived(store.activeScope);

const rows = $derived.by<Row[]>(() => {
  if (filter.trim()) return matches.map((entry) => ({ entry, depth: 0, matched: true }));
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

async function open(path: string) {
  if (dirty && !window.confirm('Discard your unsaved changes?')) return;
  opening = path;
  try {
    const data = await api.get<{ content: string; truncated: boolean; binary: boolean }>(`/api/scopes/${scopeId}/file?path=${encodeURIComponent(path)}`);
    selected = path;
    binary = data.binary;
    content = data.binary ? '' : data.content;
    original = content;
    preview = /\.(md|markdown)$/i.test(path);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    opening = null;
  }
}

async function save() {
  if (!selected || binary) return;
  saving = true;
  try {
    await api.put(`/api/scopes/${scopeId}/file`, { path: selected, content });
    original = content;
    store.toast('info', 'Saved');
    await loadChanges();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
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
      <div class="hl-row" style="justify-content:space-between">
        <span class="hl-git-name">Files</span>
        <button type="button" class="ws-btn-tiny ws-btn-icon" class:is-busy={loading} title="Reload the file tree" aria-label="Reload the file tree" disabled={loading} onclick={() => load()}>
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
      {#if changes.length > 0}
        <div class="hl-git-card" style="cursor:default">
          <span class="hl-git-name">Changed · {changes.length}</span>
          {#each changes as change (change.path)}
            <button type="button" class="hl-file-row" onclick={() => open(change.path)} disabled={opening !== null}>
              <span class="hl-chip info">{change.status}</span>
              <span class="hl-file-path">{change.path}</span>
              {#if opening === change.path}<Spinner size={11} />{/if}
            </button>
          {/each}
        </div>
      {/if}
      <div class="hl-scroll">
        {#if loading && rootEntries.length === 0}
          <p class="ws-faint small hl-artifacts-loading"><Spinner size={11} /> loading the folder…</p>
        {/if}
        {#if rows.length > 0}
          <div class="hl-tree">
            {#each rows as row (row.entry.path)}
              <button type="button" class="hl-tree-row" class:is-dir={row.entry.dir} class:on={selected === row.entry.path}
                style={`--depth:${row.depth}`} disabled={opening !== null}
                onclick={() => (row.entry.dir ? (row.matched ? void revealDir(row.entry) : void toggleDir(row.entry)) : open(row.entry.path))}>
                {#if row.entry.dir}
                  <Icon name={expanded[row.entry.path] ? 'chevron-down' : 'chevron-right'} size={12} class="hl-tree-chevron" />
                  {#if loadingDirs[row.entry.path]}<Spinner size={11} />{:else}<Icon name={expanded[row.entry.path] ? 'folder-open' : 'folder'} size={12} />{/if}
                {:else}
                  <span class="hl-tree-chevron"></span>
                  {#if opening === row.entry.path}<Spinner size={11} />{:else}<Icon name="file-text" size={12} />{/if}
                {/if}
                <span class="hl-file-path" title={row.entry.path}>
                  {row.entry.name}{#if row.matched}<span class="hl-tree-dir"> {row.entry.path.slice(0, Math.max(0, row.entry.path.length - row.entry.name.length - 1))}</span>{/if}
                </span>
                {#if !row.entry.dir}<span class="hl-tree-size">{row.entry.size > 1024 ? `${Math.round(row.entry.size / 1024)}k` : row.entry.size}</span>{/if}
              </button>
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
      {#if opening}
        <div class="hl-artifacts-loading"><Spinner size={18} /><span>Opening {opening}…</span></div>
      {:else if selected}
        <div class="hl-row" style="justify-content:space-between;margin-bottom:8px">
          <span class="hl-git-name">{selected}{dirty ? ' · unsaved' : ''}</span>
          <div class="hl-row">
            {#if !binary}
              <button type="button" class="ws-btn-small" onclick={() => (preview = !preview)} title={preview ? 'Edit the file as text' : 'Show it rendered'}>
                <Icon name={preview ? 'pencil' : 'eye'} size={13} />{preview ? 'Edit' : 'Preview'}
              </button>
            {/if}
            <button type="button" class="ws-btn-small" class:is-busy={saving} disabled={saving || !dirty || binary} onclick={save}>
              {#if saving}<Spinner size={11} />{:else}<Icon name="save" size={13} />{/if}
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
        {#if binary}
          <p class="ws-faint small">Binary file: {selected}</p>
        {:else if preview}
          <Markdown text={content} />
        {:else}
          <textarea class="hl-file-editor" bind:value={content} spellcheck="false"></textarea>
        {/if}
      {:else}
        <div class="hl-empty" style="height:auto">
          <div class="hl-empty-card">
            <h2>Artifacts</h2>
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
  .hl-tree-row:hover { background: var(--surface-hover); }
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
