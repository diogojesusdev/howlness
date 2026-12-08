<script lang="ts">
import type { GitFileChange } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';

let { scopeId }: { scopeId: string } = $props();

interface Entry {
  path: string;
  name: string;
  dir: boolean;
  size: number;
}

let entries = $state<Entry[]>([]);
let changes = $state<GitFileChange[]>([]);
let selected = $state<string | null>(null);
let content = $state('');
let original = $state('');
let binary = $state(false);
let loading = $state(false);
let saving = $state(false);
/** The file whose content is on its way: opening a big file is not instant. */
let opening = $state<string | null>(null);
let preview = $state(true);

const dirty = $derived(content !== original);

async function load() {
  if (!scopeId) return;
  loading = true;
  try {
    const tree = await api.get<{ entries: Entry[] }>(`/api/scopes/${scopeId}/files?depth=4`);
    entries = tree.entries;
    const changed = await api.get<{ changes: GitFileChange[] }>(`/api/scopes/${scopeId}/changes`);
    changes = changed.changes;
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    loading = false;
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
    await load();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    saving = false;
  }
}

$effect(() => {
  void scopeId;
  selected = null;
  content = '';
  original = '';
  void load();
});
</script>

<div class="hl-split" style="height:100%">
  <div class="hl-split-rail">
    <div class="hl-row" style="justify-content:space-between">
      <span class="hl-git-name">Files</span>
      <button type="button" class="ws-btn-tiny ws-btn-icon" class:is-busy={loading} title="Reload the file tree" aria-label="Reload the file tree" disabled={loading} onclick={() => load()}>
        {#if loading}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={13} />{/if}
      </button>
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
    <div class="hl-scroll" style="max-height:none">
      {#if loading && entries.length === 0}
        <p class="ws-faint small hl-artifacts-loading"><Spinner size={11} /> loading the folder…</p>
      {/if}
      {#each entries as entry (entry.path)}
        <button type="button" class="hl-file-row" class:on={selected === entry.path} disabled={opening !== null}
          onclick={() => entry.dir ? undefined : open(entry.path)}
          style={`padding-left:${Math.min(28, entry.path.split('/').length * 10)}px`}>
          {#if opening === entry.path}
            <Spinner size={11} />
          {:else}
            <Icon name={entry.dir ? 'folder' : 'file-text'} size={12} />
          {/if}
          <span class="hl-file-path">{entry.name}</span>
          {#if !entry.dir}<span class="ws-faint small">{entry.size > 1024 ? `${Math.round(entry.size / 1024)}k` : entry.size}</span>{/if}
        </button>
      {/each}
      {#if entries.length === 0 && !loading}<p class="ws-faint small">Nothing to show.</p>{/if}
    </div>
  </div>
  <div class="hl-split-div"></div>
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

<style>
  .hl-artifacts-loading { display: flex; align-items: center; gap: 9px; padding: 10px 4px; color: var(--muted); font: 12.5px var(--sans); }
</style>
