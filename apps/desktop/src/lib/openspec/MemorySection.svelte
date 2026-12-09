<script lang="ts">
import type { AgentMemory, AgentMemoryState, MemoryPriority } from '@howlness/protocol';
import { fmtTime } from '../format';
import Icon from '../components/Icon.svelte';
import { addMemory, deleteMemory, fetchMemory, onMemoryChanged, updateMemory } from './parity';
import './parity.css';

/**
 * What the agent keeps in mind in every session of this repo or folder (Phase
 * 5.1, port of MAI Workstation's MemoryPanel): setup facts, the user's
 * preferences, conventions. Agents write it with the memory_* tools; here the
 * user reads, edits, re-prioritises, deletes and adds notes. Collapsed by
 * default (remembered per folder); the header shows the count either way.
 */
let { scopeId }: { scopeId: string } = $props();

const SORTS: Record<string, { label: string; rank: (a: AgentMemory, b: AgentMemory) => number }> = {
  priority: { label: 'Priority', rank: () => 0 },
  updated: { label: 'Last updated', rank: (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) },
  oldest: { label: 'Least recently updated', rank: (a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt) },
  created: { label: 'Newest', rank: (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) },
};
const openKey = (id: string) => `howlness.openspec.memory.open.${id}`;

let memory = $state<AgentMemoryState | null>(null);
let error = $state<string | null>(null);
let open = $state(false);
let sort = $state('priority');
let text = $state('');
let priority = $state<MemoryPriority>('normal');
let busy = $state(false);
let editing = $state<string | null>(null);
let draft = $state('');

async function load(id: string) {
  try {
    const next = await fetchMemory(id);
    if (id !== scopeId) return;
    memory = next;
    error = null;
  } catch (failure) {
    if (id === scopeId) error = failure instanceof Error ? failure.message : String(failure);
  }
}

$effect(() => {
  const id = scopeId;
  memory = null;
  open = localStorage.getItem(openKey(id)) === '1';
  void load(id);
  // A session that saves a note publishes memory.changed for the folder.
  return onMemoryChanged(id, () => void load(id), 300);
});

function toggle() {
  open = !open;
  localStorage.setItem(openKey(scopeId), open ? '1' : '0');
}

/** The server keeps priority order; the other sorts are client-side. */
const sorted = $derived(memory ? (sort === 'priority' ? memory.memories : [...memory.memories].sort(SORTS[sort]!.rank)) : []);

async function act(run: () => Promise<AgentMemoryState>): Promise<boolean> {
  busy = true;
  try {
    memory = await run();
    error = null;
    return true;
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
    return false;
  } finally {
    busy = false;
  }
}

async function add() {
  if (await act(() => addMemory(scopeId, text, priority))) text = '';
}

function edit(note: AgentMemory) {
  editing = note.id;
  draft = note.text;
}

async function saveEdit(note: AgentMemory) {
  const next = draft.trim();
  if (next && next !== note.text && !(await act(() => updateMemory(scopeId, note.id, { text: next })))) return;
  editing = null;
}
</script>

<section class="os-mem" aria-label="Memory">
  <button type="button" class="os-mem-head os-panel-section" aria-expanded={open} onclick={toggle}
    title="Notes the agent keeps for every session of this repo or folder">
    <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} />
    <span>Memory</span>
    {#if memory}<span class="os-mem-count">{memory.memories.length}/{memory.max}</span>{/if}
  </button>
  {#if open}
    {#if error}<div class="os-banner err small" role="alert">{error}</div>{/if}
    {#if memory}
      <p class="ws-faint small os-mem-help">
        Shown to every session of this repo or folder when it starts. The agent saves, rewrites and deletes notes on its own; when it is full the oldest
        note of the lowest priority goes, and it can never drop a note of a higher priority to make room. You can edit or delete any note.
      </p>
      {#if memory.memories.length > 1}
        <label class="os-mem-sort small">Sort
          <select aria-label="Sort memories" bind:value={sort}>
            {#each Object.entries(SORTS) as [key, item] (key)}<option value={key}>{item.label}</option>{/each}
          </select>
        </label>
      {/if}
      {#if sorted.length}
        <ul class="os-mem-list" aria-label="Memories">
          {#each sorted as note (note.id)}
            <li class={`os-mem-row ${note.priority}`}>
              <select class="os-mem-priority" aria-label="Priority" title="Priority: low notes are forgotten first" value={note.priority} disabled={busy}
                onchange={(event) => void act(() => updateMemory(scopeId, note.id, { priority: event.currentTarget.value as MemoryPriority }))}>
                {#each memory.priorities as level (level)}<option value={level}>{level}</option>{/each}
              </select>
              <div class="os-mem-body">
                {#if editing === note.id}
                  <textarea class="os-mem-edit" rows="3" maxlength={memory.maxText} aria-label="Edit memory" bind:value={draft}
                    onkeydown={(event) => { if (event.key === 'Escape') editing = null; else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void saveEdit(note); }}></textarea>
                  <div class="os-mem-actions">
                    <button type="button" class="ws-btn-tiny" disabled={busy || !draft.trim()} onclick={() => void saveEdit(note)}>Save</button>
                    <button type="button" class="ws-btn-tiny" onclick={() => (editing = null)}>Cancel</button>
                  </div>
                {:else}
                  <button type="button" class="os-mem-text" title="Click to edit" onclick={() => edit(note)}>{note.text}</button>
                {/if}
                <div class="os-mem-meta">
                  <span class={`os-mem-by ${note.by}`}>{note.by === 'user' ? 'You' : 'Agent'}</span>
                  <span title={note.id}>updated {fmtTime(note.updatedAt)}</span>
                </div>
              </div>
              <button type="button" class="ws-btn-tiny ws-btn-icon" title="Delete this memory" aria-label={`Delete memory: ${note.text}`} disabled={busy}
                onclick={() => void act(() => deleteMemory(scopeId, note.id))}>
                <Icon name="trash" size={11} />
              </button>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="ws-faint small">Nothing yet. The agent saves notes as you work with it, or add one below.</p>
      {/if}
      <div class="os-mem-add">
        <textarea rows="2" maxlength={memory.maxText} aria-label="New memory" placeholder="Add a memory (a short fact or preference)" bind:value={text}></textarea>
        <div class="os-mem-actions">
          <select aria-label="New memory priority" title="Priority" bind:value={priority}>
            {#each memory.priorities as level (level)}<option value={level}>{level}</option>{/each}
          </select>
          <button type="button" class="ws-btn-tiny" disabled={busy || !text.trim()} onclick={() => void add()}><Icon name="plus" size={11} />Add</button>
        </div>
      </div>
    {/if}
  {/if}
</section>
