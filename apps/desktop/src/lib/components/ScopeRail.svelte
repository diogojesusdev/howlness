<script lang="ts">
import { splitRepoInput, pickFolder } from '../shell';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let adding = $state(false);
/** "+ New": a session that belongs to no repo or folder, so it can take a moment to open. */
let newBusy = $state(false);
let query = $state('');
let addingKind = $state<'folder' | 'repo'>('folder');
let folder = $state('');
let repoInput = $state('');
let busy = $state(false);
let browsing = $state(false);
let formError = $state<string | null>(null);
let menuFor = $state<string | null>(null);
let renaming = $state<string | null>(null);
let renameText = $state('');
let dragId = $state<string | null>(null);
/** The row whose scope is being opened or removed: the answer can be a clone on disk, so it can take a while. */
let busyId = $state<string | null>(null);

const scopes = $derived.by(() => {
  const list = store.app?.scopes ?? [];
  if (!query.trim()) return list;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((scope) => {
    const haystack = `${scope.label} ${scope.host ?? ''} ${scope.repo ?? ''} ${scope.path}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
});

function statusOf(scopeId: string) {
  const sessions = (store.app?.sessions ?? []).filter((session) => session.scopeId === scopeId && !session.archivedAt);
  return {
    waiting: sessions.filter((session) => session.state === 'needs').length,
    running: sessions.filter((session) => session.state === 'running').length,
    agents: sessions.reduce((sum, session) => sum + (session.subagentsRunning ?? 0), 0),
  };
}

async function browse() {
  browsing = true;
  try {
    const picked = await pickFolder();
    if (picked) folder = picked;
  } finally {
    browsing = false;
  }
}

async function add() {
  busy = true;
  formError = null;
  try {
    if (addingKind === 'folder') {
      await store.addScope({ kind: 'folder', path: folder.trim() });
    } else {
      const parsed = splitRepoInput(repoInput);
      if (!parsed) throw new Error('Type host/owner/name, e.g. github.com/acme/service');
      const host = parsed.host || (store.app?.settings.hosts[0] ?? '');
      if (!host) throw new Error('Type host/owner/name: no host is configured yet');
      await store.addScope({ kind: 'repo', host, repo: parsed.repo });
    }
    adding = false;
    folder = '';
    repoInput = '';
  } catch (error) {
    formError = error instanceof Error ? error.message : String(error);
  } finally {
    busy = false;
  }
}

async function newTopLevel() {
  if (newBusy) return;
  newBusy = true;
  try {
    await store.newTopLevelSession();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    newBusy = false;
  }
}

/** The + on a row: a new session inside that repo or folder. */
function startIn(id: string) {
  menuFor = null;
  store.newSessionIn(id);
}

async function open(id: string) {
  if (id === store.scopeId) return;
  busyId = id;
  try {
    await store.selectScope(id);
  } finally {
    busyId = null;
  }
}

function startRename(id: string, label: string) {
  menuFor = null;
  renaming = id;
  renameText = label;
}

async function finishRename(id: string) {
  const text = renameText.trim();
  renaming = null;
  if (text) await store.renameScope(id, text);
}

async function remove(id: string, label: string) {
  menuFor = null;
  if (!window.confirm(`Remove ${label} from the Harness? Its sessions and worktrees stay on disk.`)) return;
  busyId = id;
  try {
    await store.removeScope(id);
  } finally {
    busyId = null;
  }
}

async function drop(targetId: string) {
  if (!dragId || dragId === targetId) return;
  const ids = (store.app?.scopes ?? []).map((scope) => scope.id);
  const from = ids.indexOf(dragId);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0) return;
  ids.splice(to, 0, ...ids.splice(from, 1));
  dragId = null;
  await store.reorderScopes(ids);
}
</script>

<svelte:window
  onclick={(event) => {
    const target = event.target as HTMLElement | null;
    if (menuFor && target && !target.closest('.ws-head-menu')) menuFor = null;
  }}
  onkeydown={(event) => { if (event.key === 'Escape') menuFor = null; }} />

<div class="ws-top hz-scopes">
  <!-- A session that belongs to no repo or folder: it sits above the list, not inside a row -->
  <button type="button" class="ws-btn-new hz-new" class:is-busy={newBusy} disabled={newBusy}
    title="Start a session with no repo or folder: it runs in the app's own Scratch folder"
    aria-label="New top-level session, with no repo or folder" onclick={() => void newTopLevel()}>
    {#if newBusy}<Spinner size={12} />{:else}<Icon name="plus" size={14} stroke={2.2} />{/if}
    New
    <span class="hz-new-note">top level</span>
  </button>

  <div class="ws-sessions-head">
    <h3 class="ws-sessions-title">Repos &amp; folders</h3>
    <span class="hz-head-actions">
      <button type="button" class="ws-btn-small" class:on={adding} aria-pressed={adding} onclick={() => (adding = !adding)} title="Add a repo or a folder">
        <Icon name={adding ? 'x' : 'plus'} size={13} />{adding ? 'Close' : 'Add'}
      </button>
    </span>
  </div>

  {#if (store.app?.scopes.length ?? 0) > 3}
    <div class="hz-search-wrap">
      <Icon name="search" size={13} />
      <input class="hz-search" type="search" value={query} placeholder="Search repos and folders" aria-label="Search repos and folders"
        oninput={(event) => (query = event.currentTarget.value)}
        onkeydown={(event) => { if (event.key === 'Escape') query = ''; }} />
    </div>
  {/if}

  {#if adding}
    <form class="hz-add" aria-label="Add a repo or folder" onsubmit={(event) => { event.preventDefault(); void add(); }}>
      <div class="hz-add-kinds" role="radiogroup" aria-label="What to add">
        <button type="button" role="radio" aria-checked={addingKind === 'folder'} class="ws-chip" class:on={addingKind === 'folder'} onclick={() => (addingKind = 'folder')}>
          <Icon name="folder" size={12} />Local folder
        </button>
        <button type="button" role="radio" aria-checked={addingKind === 'repo'} class="ws-chip" class:on={addingKind === 'repo'} onclick={() => (addingKind = 'repo')}>
          <Icon name="git-branch" size={12} />Repo
        </button>
      </div>
      {#if addingKind === 'folder'}
        <div class="hz-add-row">
          <input class="ws-setup-input grow" value={folder} placeholder="Full path of the folder" aria-label="Folder path" spellcheck="false"
            oninput={(event) => (folder = event.currentTarget.value)} />
          <button type="button" class="ws-btn-small" disabled={browsing} onclick={browse}>
            {#if browsing}<Spinner size={11} />{:else}<Icon name="folder-open" size={13} />{/if}
            Browse
          </button>
        </div>
        <span class="ws-faint small">Sessions run in the folder itself (no worktree), even when it is a git repo.</span>
      {:else}
        <input class="ws-setup-input" value={repoInput} placeholder="host/owner/name" aria-label="Repository" spellcheck="false"
          oninput={(event) => (repoInput = event.currentTarget.value)} />
        <span class="ws-faint small">Sessions run in the app's own clone of this repo, or in a git worktree when you ask for one.</span>
      {/if}
      <div class="hz-add-row">
        <button type="submit" class="ws-btn-send" class:is-busy={busy} disabled={busy || (addingKind === 'folder' ? !folder.trim() : !repoInput.trim())}>
          {#if busy}<Spinner size={13} />{:else}<Icon name="plus" size={14} />{/if}
          {busy ? 'Adding…' : 'Add'}
        </button>
        <button type="button" class="ws-btn-small" onclick={() => (adding = false)}>
          <Icon name="x" size={13} />Cancel
        </button>
      </div>
      {#if formError}<div class="banner banner-error small">{formError}</div>{/if}
    </form>
  {/if}

  {#if (store.app?.scopes.length ?? 0) === 0 && !adding}
    <p class="ws-faint small">Nothing added yet. Add a repo or a folder with <strong>Add</strong>, or start a top-level session with <strong>+ New</strong>.</p>
  {/if}

  <ul class="hz-scope-list">
    {#each scopes as scope (scope.id)}
      {@const status = statusOf(scope.id)}
      {@const busyRow = busyId === scope.id}
      <li class="hz-scope-row" class:on={scope.id === store.scopeId} class:dragging={dragId === scope.id} class:hz-self={scope.self === true}
        draggable={renaming !== scope.id && !scope.self}
        ondragstart={(event) => { dragId = scope.id; event.dataTransfer?.setData('text/plain', scope.id); }}
        ondragover={(event) => event.preventDefault()}
        ondrop={(event) => { event.preventDefault(); void drop(scope.id); }}
        ondragend={() => (dragId = null)}>
        {#if renaming === scope.id}
          <span class="hz-scope hz-scope-edit">
            <input class="hz-scope-input" type="text" value={renameText} maxlength="80" aria-label={`Name of ${scope.label}`}
              oninput={(event) => (renameText = event.currentTarget.value)}
              onblur={() => finishRename(scope.id)}
              onkeydown={(event) => {
                if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
                if (event.key === 'Escape') { renaming = null; }
              }} />
          </span>
        {:else}
          <button type="button" class="hz-scope" class:active={scope.id === store.scopeId}
            title={scope.self
              ? `${scope.path} — the harness itself: sessions here change this app`
              : `${scope.kind === 'repo' ? `${scope.host}/${scope.repo}` : scope.path} (double-click to rename)`}
            onclick={() => void open(scope.id)}
            ondblclick={(event) => { if (scope.self) return; event.preventDefault(); startRename(scope.id, scope.label); }}>
            <span class="hz-scope-icon" aria-hidden="true">
              {#if busyRow}<Spinner size={12} />{:else}<Icon name={scope.self ? 'wrench' : scope.kind === 'repo' ? 'git-branch' : 'folder'} size={14} />{/if}
            </span>
            <span class="hz-scope-name">{scope.label}</span>
            {#if scope.self && store.harness?.requiresRestart}
              <span class="ws-status needs" title="Code changed: restart the harness to apply it"></span>
            {:else if status.waiting > 0}<span class="ws-status needs" title="A session waits for you"></span>
            {:else if status.running > 0}<span class="ws-status running" title="A session is working"></span>{/if}
            {#if status.agents > 0}<span class="ws-sa-badge" title={`${status.agents} sub-agent${status.agents === 1 ? '' : 's'} working`}><Icon name="git-fork" size={11} /> {status.agents}</span>{/if}
          </button>
        {/if}
        <span class="ws-head-menu hz-scope-menu">
          <button type="button" class="hz-scope-new" aria-label={`New session in ${scope.label}`} title={`New session in ${scope.label}`}
            onclick={(event) => { event.stopPropagation(); startIn(scope.id); }}>
            <Icon name="plus" size={14} stroke={2} />
          </button>
          <button type="button" class="hz-scope-more" aria-label={`Actions for ${scope.label}`} title="Open, rename or remove"
            onclick={() => (menuFor = menuFor === scope.id ? null : scope.id)}>
            <Icon name="more" size={15} stroke={2} />
          </button>
          {#if menuFor === scope.id}
            <div class="ws-menu" role="menu">
              <button type="button" class="ws-menu-item" role="menuitem" onclick={() => startIn(scope.id)}>
                <Icon name="message-square-plus" size={14} />New session
              </button>
              <button type="button" class="ws-menu-item" role="menuitem" onclick={() => { menuFor = null; void store.openIn('folder'); }}>
                <Icon name="folder-open" size={14} />Open in Explorer
              </button>
              <button type="button" class="ws-menu-item" role="menuitem" onclick={() => { menuFor = null; void store.openIn('vscode'); }}>
                <Icon name="code" size={14} />Open in VS Code
              </button>
              {#if scope.self}
                <div class="ws-menu-note">This is the harness itself: sessions here change this app. It always stays listed.</div>
              {:else}
                <button type="button" class="ws-menu-item" role="menuitem" onclick={() => startRename(scope.id, scope.label)}>
                  <Icon name="pencil" size={14} />Rename…
                </button>
                <button type="button" class="ws-menu-item danger" role="menuitem" onclick={() => remove(scope.id, scope.label)}>
                  <Icon name="trash" size={14} />Remove from tab…
                </button>
              {/if}
            </div>
          {/if}
        </span>
      </li>
    {/each}
  </ul>
</div>

<style>
  .hz-self .hz-scope-icon { color: var(--primary); }
  .ws-menu-note { padding: 4px 10px 6px; max-width: 230px; font-size: 11px; line-height: 1.4; color: var(--muted); }
</style>
