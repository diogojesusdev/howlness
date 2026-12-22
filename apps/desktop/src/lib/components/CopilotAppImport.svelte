<script lang="ts">
import Loading from '../ui/Loading.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Dialog from '../ui/Dialog.svelte';
import Button from '../ui/Button.svelte';
import { onMount } from 'svelte';
import type { CopilotAppFolder, CopilotAppImportResult, CopilotAppSessions, CopilotAppStatus } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';

/**
 * "Import from Copilot": offered only when the GitHub Copilot desktop app is on this machine. This component draws the
 * dialog only; the rail's Workspaces menu holds the entry and calls `show()` (after checking `isInstalled()`). The dialog
 * lists the folders and sessions that app shows, and copies the ones picked into howlness, where they continue on their own.
 */
let installed = $state(false);
export const isInstalled = (): boolean => installed;
let open = $state(false);
let loading = $state(false);
let importing = $state(false);
let error = $state<string | null>(null);
let folders = $state<CopilotAppFolder[]>([]);
let picked = $state<Record<string, boolean>>({});
let failures = $state<Array<{ title: string; message: string }>>([]);

onMount(() => {
  void api.get<CopilotAppStatus>('/api/copilot/app').then((status) => (installed = status.installed), () => (installed = false));
});

const selectable = (folder: CopilotAppFolder) => folder.sessions.filter((session) => !session.imported);
const chosenFolders = $derived(folders.filter((folder) => picked[folder.path] && selectable(folder).length > 0));
const chosen = $derived(chosenFolders.flatMap((folder) => selectable(folder).map((session) => session.id)));

export async function show(): Promise<void> {
  open = true;
  loading = true;
  error = null;
  failures = [];
  picked = {};
  try {
    folders = (await api.get<CopilotAppSessions>('/api/copilot/app/sessions')).folders;
  } catch (cause) {
    folders = [];
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading = false;
  }
}

function close(): void {
  if (!importing) open = false;
}

function toggleFolder(folder: CopilotAppFolder, on: boolean): void {
  picked[folder.path] = on;
}

async function run(): Promise<void> {
  importing = true;
  error = null;
  failures = [];
  try {
    const result = await api.post<CopilotAppImportResult>('/api/copilot/app/import', { sessionIds: chosen });
    const titles = new Map(folders.flatMap((folder) => folder.sessions.map((session) => [session.id, session.title] as const)));
    const done = result.outcomes.filter((outcome) => outcome.sessionId);
    failures = result.outcomes.filter((outcome) => outcome.error).map((outcome) => ({ title: titles.get(outcome.sourceId) ?? outcome.sourceId, message: outcome.error ?? '' }));
    await store.refreshState();
    if (done.length > 0) {
      store.toast('info', `Imported ${done.length} session${done.length === 1 ? '' : 's'} from Copilot`);
      const first = done[0]!;
      if (first.scopeId) await store.selectScope(first.scopeId);
      if (first.sessionId) await store.selectSession(first.sessionId);
    }
    if (failures.length === 0) open = false;
    else {
      folders = (await api.get<CopilotAppSessions>('/api/copilot/app/sessions')).folders;
      picked = {};
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    importing = false;
  }
}

</script>

{#if open}
  <!-- Rendered inside the rail's Workspaces header, whose own click collapses the panel: Dialog stops every click made in
       it, or picking a folder would collapse the rail and unmount the dialog with it. -->
  <Dialog title="Import from Copilot" label="Import sessions from Copilot" icon="copilot" width={620} locked={importing} onclose={close}>
        <p class="ws-faint small">Pick the folders to copy. Every session in a picked folder is copied into howlness and continues on its own; the Copilot app keeps the originals unchanged.</p>
        {#if loading}
          <Loading what="the Copilot app's sessions" />
        {:else if folders.length === 0 && !error}
          <EmptyState line>No sessions found in the Copilot app.</EmptyState>
        {/if}
        {#if error}<div class="banner banner-error small">{error}</div>{/if}
        <div class="cai-list">
          {#each folders as folder (folder.path)}
            {@const free = selectable(folder).length}
            <label class="cai-folder" class:done={free === 0} data-tip={folder.path}>
              <input type="checkbox" checked={!!picked[folder.path] && free > 0} disabled={free === 0 || importing}
                onchange={(event) => toggleFolder(folder, event.currentTarget.checked)} />
              <Icon name="folder" size={13} />
              <strong>{folder.label}</strong>
              <span class="ws-faint small cai-path">{folder.path}</span>
              {#if !folder.exists}<span class="cai-tag" data-tip="This folder is not on disk any more">missing</span>{/if}
              <span class="ws-faint small cai-count">{free === 0 ? 'already imported' : `${free} session${free === 1 ? '' : 's'}`}</span>
            </label>
          {/each}
        </div>
        {#if failures.length > 0}
          <div class="banner banner-error small">
            {#each failures as failure}<div>{failure.title}: {failure.message}</div>{/each}
          </div>
        {/if}
    {#snippet footer()}
      <Button disabled={importing} onclick={close}>Cancel</Button>
      <Button variant="primary" icon="download" busy={importing} disabled={importing || chosen.length === 0} onclick={() => void run()}>
        {importing ? 'Importing…' : chosenFolders.length > 0 ? `Import ${chosenFolders.length} folder${chosenFolders.length === 1 ? '' : 's'} (${chosen.length} sessions)` : 'Import'}
      </Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .cai-list { display: flex; flex-direction: column; gap: 6px; }
  .cai-folder { display: flex; align-items: center; gap: 7px; padding: 7px 10px; min-width: 0; cursor: pointer; border: 1px solid var(--border); }
  .cai-folder:hover:not(.done) { border-color: var(--primary); }
  .cai-folder.done { opacity: .55; cursor: default; }
  .cai-folder strong { white-space: nowrap; }
  .cai-path { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .cai-count { white-space: nowrap; }
  .cai-tag { font-size: var(--type-micro); color: var(--warn); border: 1px solid currentColor; padding: 0 4px; }
</style>
