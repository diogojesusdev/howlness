<script lang="ts">
import type { RepoSuggestion, RepoSuggestions, RepoTarget } from '@howlness/protocol';
import { api } from '../api';
import { pickFolder, repoSearchOf, splitRepoInput } from '../shell';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Input from '../ui/Input.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * Picking one code repo: a local folder (the native picker, or its path) or a
 * remote repo (searched through `gh`, or pasted). The one control behind the
 * rail's Add, the store's repo setup and a change's own picks, so all three ask
 * for a repo the same way and hand back the same `RepoTarget`.
 *
 * It only asks: what to do with the target (add a workspace, add it to the
 * store's list, pick it for a change) is the caller's `onAdd`.
 */
let {
  onAdd,
  onCancel = null,
  initialKind = 'folder',
  submitLabel = 'Add',
  folderHint = 'Sessions run in the folder itself (no worktree), even when it is a git repo.',
  repoHint = "Sessions run in the app's own clone of this repo, or in a git worktree when you ask for one.",
}: {
  onAdd: (target: RepoTarget) => void | Promise<void>;
  /** When given, a Cancel button is shown; the caller closes the form. */
  onCancel?: (() => void) | null;
  /** Which of the two the form opens on (a menu that already asked "folder or repo" passes its answer). */
  initialKind?: 'folder' | 'repo';
  submitLabel?: string;
  folderHint?: string;
  repoHint?: string;
} = $props();

// svelte-ignore state_referenced_locally
let kind = $state<'folder' | 'repo'>(initialKind);
let folder = $state('');
let repoInput = $state('');
let busy = $state(false);
let browsing = $state(false);
let formError = $state<string | null>(null);
/** The repos offered under the repo input, filtered by what is typed. */
let suggestions = $state<RepoSuggestion[]>([]);
let suggestNote = $state<string | null>(null);
let suggestBusy = $state(false);
let listOpen = $state(false);
/** The highlighted option, -1 when none is. */
let active = $state(-1);
let suggestSeq = 0;

const repoSearch = $derived(repoSearchOf(repoInput, store.app?.settings.hosts ?? []));

/** The engine's answer already matches the text; this keeps a slow answer for an older text from showing stale rows. */
const shownRepos = $derived.by(() => {
  const words = repoSearch.query.toLowerCase().split(/\s+/).filter(Boolean);
  return suggestions.filter((item) => words.every((word) => item.repo.toLowerCase().includes(word))).slice(0, 30);
});

// Ask the engine for repos while the repo input is live; a short pause after each keystroke, and only the newest answer counts.
$effect(() => {
  if (kind !== 'repo' || !listOpen) {
    suggestBusy = false;
    return;
  }
  const { host, query: text } = repoSearch;
  const seq = ++suggestSeq;
  suggestBusy = true;
  const timer = setTimeout(async () => {
    try {
      const params = new URLSearchParams({ q: text });
      if (host) params.set('host', host);
      const result = await api.get<RepoSuggestions>(`/api/repos?${params}`);
      if (seq !== suggestSeq) return;
      suggestions = result.repos;
      suggestNote = result.note;
    } catch (error) {
      if (seq !== suggestSeq) return;
      suggestions = [];
      suggestNote = error instanceof Error ? error.message : String(error);
    } finally {
      if (seq === suggestSeq) suggestBusy = false;
    }
  }, 250);
  return () => clearTimeout(timer);
});

function pickRepo(item: RepoSuggestion) {
  repoInput = `${item.host}/${item.repo}`;
  listOpen = false;
  active = -1;
}

function repoKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (shownRepos.length === 0) return;
    event.preventDefault();
    listOpen = true;
    const step = event.key === 'ArrowDown' ? 1 : -1;
    active = (active + step + shownRepos.length) % shownRepos.length;
  } else if (event.key === 'Enter' && listOpen && active >= 0 && shownRepos[active]) {
    // Enter on a highlighted row fills the input; the next Enter adds it.
    event.preventDefault();
    pickRepo(shownRepos[active]!);
  } else if (event.key === 'Escape' && listOpen) {
    event.preventDefault();
    listOpen = false;
  }
}

/** The native picker: a chosen folder is added at once, with nothing more to confirm. */
async function browse() {
  browsing = true;
  try {
    const picked = await pickFolder();
    if (picked) {
      folder = picked;
      await add(picked);
    }
  } finally {
    browsing = false;
  }
}

/** The target the form holds now, or an error naming what is missing. */
function target(pickedFolder?: string): RepoTarget {
  if (kind === 'folder') {
    const value = (pickedFolder ?? folder).trim();
    if (!value) throw new Error('Give the full path of the folder');
    return { kind: 'folder', path: value };
  }
  const parsed = splitRepoInput(repoInput);
  if (!parsed) throw new Error('Paste a repo URL, or type host/owner/name, e.g. github.com/acme/service');
  const host = parsed.host || (store.app?.settings.hosts[0] ?? '');
  if (!host) throw new Error('Type host/owner/name: no host is configured yet');
  return { kind: 'repo', host, repo: parsed.repo };
}

async function add(pickedFolder?: string) {
  if (busy) return;
  busy = true;
  formError = null;
  try {
    await onAdd(target(pickedFolder));
    folder = '';
    repoInput = '';
    listOpen = false;
  } catch (error) {
    formError = error instanceof Error ? error.message : String(error);
  } finally {
    busy = false;
  }
}
</script>

<form class="hz-add" aria-label="Pick a repo or folder" onsubmit={(event) => { event.preventDefault(); void add(); }}>
  <div class="hz-add-kinds" role="radiogroup" aria-label="What to pick">
    <button type="button" role="radio" aria-checked={kind === 'folder'} class="ws-chip" class:on={kind === 'folder'} onclick={() => (kind = 'folder')}>
      <Icon name="folder" size={12} />Local folder
    </button>
    <button type="button" role="radio" aria-checked={kind === 'repo'} class="ws-chip" class:on={kind === 'repo'} onclick={() => { kind = 'repo'; listOpen = true; }}>
      <Icon name="git-branch" size={12} />Repo
    </button>
  </div>
  {#if kind === 'folder'}
    <div class="hz-add-row">
      <Input value={folder} placeholder="Full path of the folder" aria-label="Folder path" spellcheck="false" oninput={(event) => (folder = event.currentTarget.value)} class="ws-setup-input grow" />
      <Button disabled={browsing} onclick={browse}>
        {#if browsing}<Spinner size={11} />{:else}<Icon name="folder-open" size={13} />{/if}
        Browse
      </Button>
    </div>
    {#if folderHint}<span class="ws-faint small">{folderHint}</span>{/if}
  {:else}
    <div class="hz-combo">
      <Input class="ws-setup-input" value={repoInput} placeholder="Paste a repo URL, or type to search" aria-label="Repository" spellcheck="false" autocomplete="off"
        role="combobox" aria-expanded={listOpen} aria-controls="hz-repo-list" aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `hz-repo-${active}` : undefined}
        onfocus={() => (listOpen = true)}
        onblur={() => (listOpen = false)}
        oninput={(event) => { repoInput = event.currentTarget.value; listOpen = true; active = -1; }}
        onkeydown={repoKeydown} />
      {#if listOpen}
        <ul class="hz-repo-list" id="hz-repo-list" role="listbox" aria-label="Repos you can add">
          {#each shownRepos as item, index (`${item.host}/${item.repo}`)}
            <!-- mousedown, not click: the input must not lose focus (and close the list) before the pick lands. -->
            <li id={`hz-repo-${index}`} role="option" aria-selected={index === active} class="hz-repo-opt" class:on={index === active}
              onmousedown={(event) => { event.preventDefault(); pickRepo(item); }} onmouseenter={() => (active = index)}>
              <span class="hz-repo-name">{item.repo}{#if item.private}<span class="hz-repo-tag">private</span>{/if}</span>
              <span class="hz-repo-meta">{item.host}{item.description ? ` · ${item.description}` : ''}</span>
            </li>
          {/each}
          {#if suggestBusy}
            <li class="hz-repo-note" role="presentation"><Spinner size={10} />Looking up repos…</li>
          {:else if shownRepos.length === 0}
            <li class="hz-repo-note" role="presentation">{suggestNote ?? (repoSearch.query ? 'No matching repos. A pasted URL still works.' : 'Nothing to suggest yet. A pasted URL still works.')}</li>
          {:else if suggestNote}
            <li class="hz-repo-note" role="presentation">{suggestNote}</li>
          {/if}
        </ul>
      {/if}
    </div>
    {#if repoHint}<span class="ws-faint small">{repoHint}</span>{/if}
  {/if}
  <div class="hz-add-row">
    <Button variant="send" class={` ${busy ? 'is-busy' : ''}`} type="submit" disabled={busy || (kind === 'folder' ? !folder.trim() : !repoInput.trim())}>
      {#if busy}<Spinner size={13} />{:else}<Icon name="plus" size={14} />{/if}
      {busy ? 'Adding…' : submitLabel}
    </Button>
    {#if onCancel}
      <Button onclick={onCancel}>
        <Icon name="x" size={13} />Cancel
      </Button>
    {/if}
  </div>
  {#if formError}<div class="banner banner-error small">{formError}</div>{/if}
</form>
