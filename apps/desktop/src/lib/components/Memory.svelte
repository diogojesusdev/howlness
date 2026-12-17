<script lang="ts">
import Textarea from '../ui/Textarea.svelte';
import Chip from '../ui/Chip.svelte';
import Select from '../ui/Select.svelte';
import Button from '../ui/Button.svelte';
import type { AgentMemory, AgentMemoryState, MemoryPriority } from '@howlness/protocol';
import { untrack } from 'svelte';
import { fmtTime } from '../format';
import Icon from './Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Spinner from './Spinner.svelte';
import { store } from '../store.svelte';
import { addMemory, clearMemory, deleteMemory, fetchMemory, onMemoryChanged, updateMemory } from '../openspec/parity';
import { filterNotes } from '../memoryFind';
import MemoryFind from './MemoryFind.svelte';
import '../openspec/openspec.css';
import '../openspec/parity.css';

/**
 * The scope's agent memory as a page of its own (5.1): what every session of
 * this repo or folder is shown when it opens. Agents keep it with the memory_*
 * tools while they work; this tab is where the user reads it, rewrites a note,
 * raises or lowers its priority, deletes one, or adds one of their own.
 */
let { scopeId }: { scopeId: string } = $props();

const SORTS: Record<string, { label: string; rank: (a: AgentMemory, b: AgentMemory) => number }> = {
  priority: { label: 'Priority', rank: () => 0 },
  updated: { label: 'Last updated', rank: (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) },
  oldest: { label: 'Least recently updated', rank: (a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt) },
  created: { label: 'Newest', rank: (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) },
};

let memory = $state<AgentMemoryState | null>(null);
let error = $state<string | null>(null);
let sort = $state('priority');
let text = $state('');
let priority = $state<MemoryPriority>('normal');
let busy = $state(false);
let editing = $state<string | null>(null);
let draft = $state('');
let confirmClear = $state(false);
let confirmEl = $state<HTMLElement | null>(null);
/** What the find field holds, and the page it filters: Ctrl+F opens it only while this page is on screen. */
let query = $state('');
let pageRoot = $state<HTMLElement>();
/** Only the newest load may write the state: switching scopes quickly must not show the old memory. */
let loadSeq = 0;

const scope = $derived(store.scope(scopeId));
const full = $derived(!!memory && memory.memories.length >= memory.max);

async function load(id: string): Promise<void> {
  if (!id) return;
  const seq = ++loadSeq;
  try {
    const next = await fetchMemory(id);
    if (seq !== loadSeq) return;
    memory = next;
    error = null;
  } catch (failure) {
    if (seq === loadSeq) error = failure instanceof Error ? failure.message : String(failure);
  }
}

$effect(() => {
  const id = scopeId;
  untrack(() => {
    memory = null;
    error = null;
    editing = null;
    text = '';
    query = '';
  });
  void load(id);
  // A session that saves a note publishes memory.changed for the folder.
  return onMemoryChanged(id, () => void load(id), 300);
});

/** The server keeps priority order; the other sorts are client-side. */
const sorted = $derived(memory ? (sort === 'priority' ? memory.memories : [...memory.memories].sort(SORTS[sort]!.rank)) : []);
/** The notes the find keeps, in the same order: sorting and everything else still work on the list as it was. */
const found = $derived(filterNotes(sorted, query));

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

async function clearAll(): Promise<void> {
  await act(() => clearMemory(scopeId));
  confirmClear = false;
}

// Cancel has focus when the confirmation opens, so Enter never deletes by accident.
$effect(() => {
  if (confirmClear) confirmEl?.querySelector<HTMLElement>('[data-cancel]')?.focus();
});

async function add(): Promise<void> {
  if (await act(() => addMemory(scopeId, text, priority))) text = '';
}

function edit(note: AgentMemory): void {
  editing = note.id;
  draft = note.text;
}

async function saveEdit(note: AgentMemory): Promise<void> {
  const next = draft.trim();
  if (next && next !== note.text && !(await act(() => updateMemory(scopeId, note.id, { text: next })))) return;
  editing = null;
}
</script>

<div class="mem-page" bind:this={pageRoot}>
  <header class="mem-head">
    <div class="mem-intro">
      <h2>Memory</h2>
      <p class="ws-faint small">
        What the agents remember of <strong>{scope?.label ?? 'this repo or folder'}</strong>. Every session is shown these notes when it starts, and
        keeps them with <code>memory_save</code>, <code>memory_update</code>, <code>memory_delete</code> and <code>memory_list</code>.
        It is a small cache: when it is full the oldest note of the lowest priority goes, and a note never pushes out one of a higher priority.
        An agent cannot delete a note while a lower-priority note exists; you can delete any of them.
      </p>
    </div>
    <div class="mem-tools">
      {#if memory && memory.memories.length > 0}
        <MemoryFind bind:query shown={found.length} total={sorted.length} root={pageRoot} label="Find in this memory" placeholder="Find a note" />
      {/if}
      {#if memory}
        <Chip tone={full ? 'warn' : ''} title={full ? 'Full: new notes replace the oldest low-priority ones' : 'Room left for more notes'}><Icon name="sparkles" size={11} />{memory.memories.length}/{memory.max}</Chip>
        {#if memory.memories.length > 0}
          <Button size="sm" variant="danger" icon="trash" disabled={busy} title="Delete every note of this memory" onclick={() => (confirmClear = true)}>Clear all</Button>
        {/if}
        {#if memory.memories.length > 1}
          <label class="os-mem-sort small">Sort
            <Select options={Object.entries(SORTS).map(([key, item]) => ({ value: key, label: item.label }))} value={sort} onchange={(next) => { sort = next as typeof sort; }} ariaLabel="Sort memories" />
          </label>
        {/if}
      {/if}
    </div>
  </header>

  <div class="mem-body">
    {#if error}<div class="os-banner err small" role="alert">{error}</div>{/if}
    {#if !memory}
      <p class="ws-faint small mem-loading"><Spinner size={12} /> opening the memory…</p>
    {:else if found.length}
      <ul class="os-mem-list mem-list" aria-label="Memories">
        {#each found as note (note.id)}
          <li class={`os-mem-row ${note.priority}`}>
            <Select options={memory.priorities.map((level) => ({ value: level, label: level }))} value={note.priority} onchange={(next) => void act(() => updateMemory(scopeId, note.id, { priority: next as MemoryPriority }))} disabled={busy} ariaLabel="Priority: the lowest ones are forgotten first" />
            <div class="os-mem-body">
              {#if editing === note.id}
                <Textarea rows={3} maxlength={memory.maxText} aria-label="Edit memory" bind:value={draft} onkeydown={(event) => { if (event.key === 'Escape') editing = null; else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void saveEdit(note); }} class="os-mem-edit" />
                <div class="os-mem-actions">
                  <Button size="sm" disabled={busy || !draft.trim()} onclick={() => void saveEdit(note)}>Save</Button>
                  <Button size="sm" onclick={() => (editing = null)}>Cancel</Button>
                  <span class="ws-faint">Ctrl+Enter saves, Esc cancels</span>
                </div>
              {:else}
                <button type="button" class="os-mem-text" title="Click to edit" onclick={() => edit(note)}>{note.text}</button>
              {/if}
              <div class="os-mem-meta">
                <span class={`os-mem-by ${note.by}`}>{note.by === 'user' ? 'You' : 'Agent'}</span>
                <span title={note.id}>updated {fmtTime(note.updatedAt)}</span>
              </div>
            </div>
            <IconButton icon="trash" label="Delete this memory" disabled={busy} onclick={() => void act(() => deleteMemory(scopeId, note.id))} />
          </li>
        {/each}
      </ul>
    {:else if sorted.length}
      <p class="ws-faint small">No note matches “{query.trim()}”.</p>
    {:else}
      <p class="ws-faint small">Nothing yet. A session saves notes as you work with it, or add one below.</p>
    {/if}

    {#if memory}
      <div class="os-mem-add mem-add" role="group" aria-label="Add a memory">
        <Textarea rows={2} maxlength={memory.maxText} aria-label="New memory" placeholder="Add a memory (a short fact or preference)" bind:value={text} />
        <div class="os-mem-actions">
          <span class="ws-faint small">{text.length}/{memory.maxText}</span>
          <Select options={memory.priorities.map((level) => ({ value: level, label: level }))} value={priority} onchange={(next) => { priority = next as typeof priority; }} ariaLabel="New memory priority" />
          <Button disabled={busy || !text.trim()} onclick={() => void add()}><Icon name="plus" size={12} />Add</Button>
        </div>
      </div>
    {/if}
  </div>
</div>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape' && confirmClear) confirmClear = false; }} />

{#if confirmClear && memory}
  <div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) confirmClear = false; }}>
    <div class="hl-modal mem-confirm" role="alertdialog" aria-modal="true" aria-label="Clear all memory" bind:this={confirmEl}>
      <header class="hl-modal-head">
        <span><Icon name="trash" size={14} /> Clear all memory?</span>
        <IconButton icon="x" label="Cancel" onclick={() => (confirmClear = false)} />
      </header>
      <div class="hl-modal-body">
        <p class="mem-confirm-text">
          This deletes <strong>{memory.memories.length} {memory.memories.length === 1 ? 'note' : 'notes'}</strong> of
          <strong>{scope?.label ?? 'this repo or folder'}</strong>. Agents will no longer be shown them. This cannot be undone.
        </p>
        <div class="mem-confirm-foot">
          <Button data-cancel onclick={() => (confirmClear = false)}>Cancel</Button>
          <Button variant="danger" icon="trash" busy={busy} disabled={busy} onclick={() => void clearAll()}>Delete {memory.memories.length === 1 ? 'the note' : `all ${memory.memories.length} notes`}</Button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .mem-confirm { width: min(440px, 92vw); }
  .mem-confirm-text { margin: 0; font-size: 12.5px; line-height: 1.5; }
  .mem-confirm-foot { display: flex; justify-content: flex-end; gap: 8px; }
  .mem-page { display: grid; grid-template-rows: auto minmax(0, 1fr); height: 100%; min-height: 0; }
  .mem-head { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: flex-start; justify-content: space-between;
    padding: 12px 16px 10px; border-bottom: 1px solid var(--border); }
  .mem-intro { min-width: 0; max-width: 76ch; }
  .mem-intro h2 { margin: 0 0 3px; font-size: 15px; font-weight: 700; }
  .mem-intro p { margin: 0; }
  .mem-intro code { font: 11.5px var(--mono); color: var(--accent); }
  .mem-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .mem-body { min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 10px; padding: 12px 16px 14px; }
  .mem-list { gap: 8px; }
  .mem-add { padding-top: 6px; border-top: 1px solid var(--border); }
  .mem-loading { display: flex; align-items: center; gap: 8px; }
</style>
