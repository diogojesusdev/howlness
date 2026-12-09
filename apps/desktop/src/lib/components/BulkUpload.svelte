<script lang="ts">
import type { BulkInstallResult, BulkItem, BulkOutcome } from '@howlness/protocol';
import { api } from '../api';
import { collectItems, pickedFromDrop, pickedFromInput, type PickedFile } from '../configure/collect';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import ImportReview from './ImportReview.svelte';
import Spinner from './Spinner.svelte';

let {
  kind,
  cwd = '',
  projectCwd = '',
  onDone,
  onCancel,
}: {
  kind: 'skill' | 'agent';
  cwd?: string;
  projectCwd?: string;
  onDone: () => void | Promise<void>;
  onCancel: () => void;
} = $props();

const endpoint = $derived(kind === 'skill' ? '/api/skills/bulk' : '/api/agents/bulk');
const noun = $derived(kind === 'skill' ? 'skill' : 'agent');

let items = $state<BulkItem[]>([]);
let skipped = $state<string[]>([]);
let outcomes = $state<BulkOutcome[]>([]);
let target = $state<'user' | 'project'>('user');
let overwrite = $state(false);
let reading = $state(false);
let installing = $state(false);
let installed = $state(false);
let over = $state(false);
let fileInput = $state<HTMLInputElement | null>(null);
let folderInput = $state<HTMLInputElement | null>(null);

$effect(() => {
  // Folder picking is a non-standard attribute; set it directly.
  folderInput?.setAttribute('webkitdirectory', '');
});

const projectDir = $derived(projectCwd || cwd);
const ready = $derived(outcomes.filter((entry) => entry.status === 'added' || entry.status === 'replaced').length);

async function call(dryRun: boolean): Promise<BulkInstallResult> {
  return api.post<BulkInstallResult>(endpoint, {
    items,
    target,
    cwd: target === 'project' ? projectDir : '',
    overwrite,
    dryRun,
  });
}

async function check(): Promise<void> {
  if (items.length === 0) {
    outcomes = [];
    return;
  }
  try {
    outcomes = (await call(true)).outcomes;
  } catch (error) {
    outcomes = [];
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function consume(picked: PickedFile[]): Promise<void> {
  if (picked.length === 0) return;
  reading = true;
  installed = false;
  try {
    const collected = await collectItems(picked);
    // Picking again adds to the batch; the same path replaces its earlier copy.
    const byPath = new Map(items.map((item) => [item.relPath, item]));
    for (const item of collected.items) byPath.set(item.relPath, item);
    items = [...byPath.values()];
    skipped = [...skipped, ...collected.skipped];
    await check();
  } finally {
    reading = false;
  }
}

async function onPick(event: Event): Promise<void> {
  const input = event.currentTarget as HTMLInputElement;
  const picked = pickedFromInput(input.files);
  input.value = '';
  await consume(picked);
}

async function onDrop(event: DragEvent): Promise<void> {
  event.preventDefault();
  over = false;
  if (!event.dataTransfer) return;
  await consume(await pickedFromDrop(event.dataTransfer));
}

async function install(): Promise<void> {
  installing = true;
  try {
    const result = await call(false);
    outcomes = result.outcomes;
    installed = true;
    const done = result.outcomes.filter((entry) => entry.status === 'added' || entry.status === 'replaced').length;
    const failed = result.outcomes.length - done;
    store.toast(failed ? 'error' : 'info', `${done} ${noun}${done === 1 ? '' : 's'} installed${failed ? `, ${failed} not installed` : ''}`);
    await onDone();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    installing = false;
  }
}

function clear(): void {
  items = [];
  skipped = [];
  outcomes = [];
  installed = false;
}
</script>

<div class="bulk">
  <header class="bulk-head">
    <span><Icon name="upload" size={13} /> Upload {noun}s</span>
    <span class="ws-faint small">
      {#if kind === 'skill'}
        Several <code>SKILL.md</code> files, whole skill folders, or a <code>.zip</code> of them.
      {:else}
        Several <code>.agent.md</code> files, a folder of them, or a <code>.zip</code>.
      {/if}
    </span>
  </header>

  <div
    class="drop"
    class:over
    role="group"
    aria-label={`Drop ${noun} files here`}
    ondragover={(event) => { event.preventDefault(); over = true; }}
    ondragleave={() => (over = false)}
    ondrop={onDrop}>
    {#if reading}
      <Spinner size={14} /> Reading files…
    {:else}
      <Icon name="upload" size={16} />
      <span>Drop files or folders here</span>
      <span class="ws-faint small">or</span>
      <button type="button" class="ws-btn-small" onclick={() => fileInput?.click()}>Choose files</button>
      <button type="button" class="ws-btn-small" onclick={() => folderInput?.click()}>Choose folder</button>
    {/if}
    <input bind:this={fileInput} type="file" multiple hidden accept=".md,.zip,.txt,.json,.yaml,.yml" onchange={onPick} />
    <input bind:this={folderInput} type="file" multiple hidden onchange={onPick} />
  </div>

  {#if outcomes.length > 0 || skipped.length > 0}
    <ImportReview {outcomes} {skipped} dryRun={!installed} />
  {/if}

  <div class="bulk-actions">
    <label class="hl-field" style="min-width:170px"><span>Install into</span>
      <select bind:value={target} onchange={check} disabled={installing || installed}>
        <option value="user">Your library</option>
        <option value="project" disabled={!projectDir}>This folder</option>
      </select>
    </label>
    <label class="bulk-check">
      <input type="checkbox" bind:checked={overwrite} onchange={check} disabled={installing || installed} />
      Replace {noun}s that already exist
    </label>
    <span class="bulk-spacer"></span>
    {#if installed}
      <button type="button" class="ws-btn-small" onclick={clear}>Upload more</button>
      <button type="button" class="ws-btn-send" onclick={onCancel}>Done</button>
    {:else}
      <button type="button" class="ws-btn-send" class:is-busy={installing} disabled={installing || reading || ready === 0} onclick={install}>
        {#if installing}<Spinner size={13} />{:else}<Icon name="arrow-down" size={13} />{/if}
        Install {ready || ''} {noun}{ready === 1 ? '' : 's'}
      </button>
      {#if items.length > 0}<button type="button" class="ws-btn-small" disabled={installing} onclick={clear}>Clear</button>{/if}
      <button type="button" class="ws-btn-small" disabled={installing} onclick={onCancel}>Cancel</button>
    {/if}
  </div>
</div>

<style>
  .bulk { display: grid; gap: 8px; border: 1px solid var(--border-strong); padding: 9px; margin-top: 6px; }
  .bulk-head { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; font: 12px var(--mono); }
  .drop { display: flex; gap: 10px; align-items: center; justify-content: center; flex-wrap: wrap; padding: 16px; border: 1px dashed var(--border-strong); color: var(--muted); }
  .drop.over { border-color: var(--primary); background: #2a2413; color: var(--text); }
  .bulk-actions { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; }
  .bulk-check { display: inline-flex; gap: 6px; align-items: center; font-size: 12px; padding-bottom: 6px; }
  .bulk-spacer { flex: 1; }
</style>
