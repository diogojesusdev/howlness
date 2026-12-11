<script lang="ts">
import { onMount } from 'svelte';
import type { CopilotAppFolder, CopilotAppImportResult, CopilotAppSessions, CopilotAppStatus } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * "Import from Copilot": shown only when the GitHub Copilot desktop app is on this machine. It opens a list of the
 * folders and sessions that app shows, and copies the ones picked into howlness, where they continue on their own.
 */
let installed = $state(false);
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
const chosen = $derived(Object.keys(picked).filter((id) => picked[id]));

async function show(): Promise<void> {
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
  for (const session of selectable(folder)) picked[session.id] = on;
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

const when = (value: string | null) => (value ? new Date(value).toLocaleDateString() : '');
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape' && open) close(); }} />

{#if installed}
  <button type="button" class="ws-btn-small" title="Copy sessions from the GitHub Copilot app into howlness"
    onclick={(event) => { event.stopPropagation(); void show(); }}>
    <Icon name="arrow-down" size={13} />Import from Copilot
  </button>
{/if}

{#if open}
  <div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div class="hl-modal cai-dialog" role="dialog" aria-modal="true" aria-label="Import sessions from Copilot">
      <header class="hl-modal-head">
        <span><Icon name="arrow-down" size={14} /> Import from Copilot</span>
        <button type="button" class="ws-btn-icon" aria-label="Close" title="Close" disabled={importing} onclick={close}>
          <Icon name="x" size={14} />
        </button>
      </header>
      <div class="hl-modal-body">
        <p class="ws-faint small">Pick the sessions to copy. The copies continue on their own in howlness; the Copilot app keeps the originals unchanged.</p>
        {#if loading}
          <p class="ws-faint small"><Spinner size={11} /> Reading the Copilot app…</p>
        {:else if folders.length === 0 && !error}
          <p class="ws-faint small">No sessions found in the Copilot app.</p>
        {/if}
        {#if error}<div class="banner banner-error small">{error}</div>{/if}
        <div class="cai-list">
          {#each folders as folder (folder.path)}
            {@const free = selectable(folder)}
            {@const allOn = free.length > 0 && free.every((session) => picked[session.id])}
            <section class="cai-folder">
              <label class="cai-folder-head" title={folder.path}>
                <input type="checkbox" checked={allOn} disabled={free.length === 0 || importing} onchange={(event) => toggleFolder(folder, event.currentTarget.checked)} />
                <Icon name="folder" size={13} />
                <strong>{folder.label}</strong>
                <span class="ws-faint small">{folder.path}</span>
                {#if !folder.exists}<span class="cai-tag" title="This folder is not on disk any more">missing</span>{/if}
              </label>
              {#each folder.sessions as session (session.id)}
                <label class="cai-session" class:done={session.imported}>
                  <input type="checkbox" checked={!!picked[session.id] || session.imported} disabled={session.imported || importing}
                    onchange={(event) => (picked[session.id] = event.currentTarget.checked)} />
                  <span class="cai-title">{session.title}</span>
                  <span class="ws-faint small">{session.imported ? 'already imported' : when(session.updatedAt)}</span>
                </label>
              {/each}
            </section>
          {/each}
        </div>
        {#if failures.length > 0}
          <div class="banner banner-error small">
            {#each failures as failure}<div>{failure.title}: {failure.message}</div>{/each}
          </div>
        {/if}
        <div class="cai-foot">
          <button type="button" class="ws-btn-small" disabled={importing} onclick={close}>Close</button>
          <button type="button" class="ws-btn-send" class:is-busy={importing} disabled={importing || chosen.length === 0} onclick={() => void run()}>
            {#if importing}<Spinner size={13} />{:else}<Icon name="arrow-down" size={14} />{/if}
            {importing ? 'Importing…' : chosen.length > 0 ? `Import ${chosen.length}` : 'Import'}
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .cai-dialog { width: min(620px, 94vw); }
  .cai-list { max-height: 52vh; overflow: auto; margin: 8px 0; display: flex; flex-direction: column; gap: 8px; }
  .cai-folder { border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; }
  .cai-folder-head, .cai-session { display: flex; align-items: center; gap: 7px; padding: 3px 0; cursor: pointer; min-width: 0; }
  .cai-folder-head strong { white-space: nowrap; }
  .cai-folder-head span.small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .cai-session { padding-left: 22px; }
  .cai-session.done { opacity: .55; cursor: default; }
  .cai-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; }
  .cai-tag { font-size: 10.5px; color: var(--warn); border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; }
  .cai-foot { display: flex; justify-content: flex-end; gap: 8px; }
</style>
