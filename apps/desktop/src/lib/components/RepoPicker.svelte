<script lang="ts" module>
/** Numbers the ids of the forms on screen, so two open pickers never share one. */
let pickers = 0;
</script>

<script lang="ts">
import type { RepoSuggestion, RepoSuggestions, RepoTarget } from '@howlness/protocol';
import { tick } from 'svelte';
import { api } from '../api';
import { pickFolder, repoSearchOf, splitRepoInput } from '../shell';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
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
 *
 * Compact on purpose: an optional Folder / Repo segment, then the field with its action on one line, and the
 * way out as a small ✕ (never a word-sized button). The repo list is one line per repo (`owner/` dimmed, the name
 * bold, the description trailing) and picking a row adds it at once: there is no second "Next" press after the
 * choice. It is measured by its own width, not the window's — the rail can be 190px — and under that the action
 * folds under the field instead of squeezing it to nothing.
 */
let {
  onAdd,
  onCancel = null,
  initialKind = 'folder',
  submitLabel = 'Add',
  folderHint = 'Sessions run in the folder itself (no worktree), even when it is a git repo.',
  repoHint = "Sessions run in the app's own clone of this repo, or in a git worktree when you ask for one.",
  repoOnly = false,
}: {
  onAdd: (target: RepoTarget) => void | Promise<void>;
  /** When given, a Cancel button is shown; the caller closes the form. */
  onCancel?: (() => void) | null;
  /** Which of the two the form opens on (a menu that already asked "folder or repo" passes its answer). */
  initialKind?: 'folder' | 'repo';
  submitLabel?: string;
  folderHint?: string;
  repoHint?: string;
  /** Asks for a remote repo only: no Folder/Repo segment, the field is focused at once. */
  repoOnly?: boolean;
} = $props();

/** Several forms can be on screen (the rail's and a change's): every id this one owns is its own. */
const uid = `hz-pick-${++pickers}`;
const listId = `${uid}-list`;
const hintId = `${uid}-hint`;

// svelte-ignore state_referenced_locally
let kind = $state<'folder' | 'repo'>(repoOnly ? 'repo' : initialKind);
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
/** The field of the kind showing, so switching kind puts the caret where typing goes. */
let field = $state<HTMLInputElement | null>(null);

const repoSearch = $derived(repoSearchOf(repoInput, store.app?.settings.hosts ?? []));

// A picker that can only ask for a repo is opened to type in: its suggestions open with the focus.
$effect(() => {
  if (repoOnly) void tick().then(() => field?.focus());
});

/** The engine's answer already matches the text; this keeps a slow answer for an older text from showing stale rows. */
const shownRepos = $derived.by(() => {
  const words = repoSearch.query.toLowerCase().split(/\s+/).filter(Boolean);
  return suggestions.filter((item) => words.every((word) => item.repo.toLowerCase().includes(word))).slice(0, 30);
});

/** Switching kind: the field and its own actions come and go, and the caret goes into the field that just appeared. */
function choose(next: 'folder' | 'repo') {
  if (next === kind) return;
  kind = next;
  formError = null;
  active = -1;
  // Repo mode opens its suggestions (that is what the search effect waits on); folder mode has none.
  listOpen = next === 'repo';
  void tick().then(() => field?.focus());
}

/** The segment is a radio group: the arrow keys move between its two options. */
function kindKeydown(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  choose(kind === 'folder' ? 'repo' : 'folder');
}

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

/** A row of the list is the answer: it fills the field and adds it, so choosing costs one click. */
function pickRepo(item: RepoSuggestion) {
  repoInput = `${item.host}/${item.repo}`;
  listOpen = false;
  active = -1;
  void add();
}

/** `owner/` and `name` apart, so the name (what is searched for) reads first. */
const splitName = (repo: string) => {
  const slash = repo.lastIndexOf('/');
  return slash < 0 ? { owner: '', name: repo } : { owner: repo.slice(0, slash + 1), name: repo.slice(slash + 1) };
};
/** The host is only said when the list mixes hosts; one host on every row is noise. */
const manyHosts = $derived(new Set(shownRepos.map((item) => item.host)).size > 1);

function repoKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (shownRepos.length === 0) return;
    event.preventDefault();
    listOpen = true;
    const step = event.key === 'ArrowDown' ? 1 : -1;
    active = (active + step + shownRepos.length) % shownRepos.length;
  } else if (event.key === 'Enter' && listOpen && active >= 0 && shownRepos[active]) {
    // Enter on a highlighted row adds it.
    event.preventDefault();
    pickRepo(shownRepos[active]!);
  } else if (event.key === 'Escape' && listOpen) {
    event.preventDefault();
    listOpen = false;
  }
}

/** Escape closes the suggestion list first, then the form (when its caller gave a way out). */
function formKeydown(event: KeyboardEvent) {
  // The field's own handler closes the list and marks the event: one Escape must not also close the form.
  if (event.key !== 'Escape' || event.defaultPrevented || listOpen || !onCancel) return;
  event.preventDefault();
  onCancel();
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
    if (!value) throw new Error('Enter a folder path, or Browse');
    return { kind: 'folder', path: value };
  }
  const parsed = splitRepoInput(repoInput);
  if (!parsed) throw new Error('Paste a repo URL, or type host/owner/name');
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

<!-- The form listens for Escape only to close itself; every key it acts on comes from a field inside it. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form class="hz-add" aria-label="Pick a repo or folder" onsubmit={(event) => { event.preventDefault(); void add(); }} onkeydown={formKeydown}>
  {#snippet cancel()}
    {#if onCancel}<IconButton quiet size="sm" icon="x" label="Cancel: close without adding" class="hz-add-cancel" onclick={onCancel} />{/if}
  {/snippet}
  {#if !repoOnly}
    <div class="hz-add-head">
      <div class="ws-seg hz-add-kinds" role="radiogroup" aria-label="What to pick" tabindex={-1} onkeydown={kindKeydown}>
        <button type="button" role="radio" aria-checked={kind === 'folder'} title={folderHint} onclick={() => choose('folder')}>
          <Icon name="folder" size={11} />Folder
        </button>
        <button type="button" role="radio" aria-checked={kind === 'repo'} title={repoHint} onclick={() => choose('repo')}>
          <Icon name="git-branch" size={11} />Repo
        </button>
      </div>
      <span class="grow"></span>
      {@render cancel()}
    </div>
  {/if}
  <div class="hz-pick">
    <div class="hz-pick-field">
      {#if kind === 'folder'}
        <Input bind:el={field} class="hz-pick-input" value={folder} placeholder="Folder path" aria-label="Folder path"
          aria-describedby={hintId} spellcheck="false" oninput={(event) => (folder = event.currentTarget.value)} />
      {:else}
        <Input bind:el={field} class="hz-pick-input" value={repoInput} placeholder="Search repos, or paste a URL" aria-label="Repository"
          aria-describedby={hintId} spellcheck="false" autocomplete="off"
          role="combobox" aria-expanded={listOpen} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${uid}-opt-${active}` : undefined}
          onfocus={() => (listOpen = true)}
          onblur={() => (listOpen = false)}
          oninput={(event) => { repoInput = event.currentTarget.value; listOpen = true; active = -1; }}
          onkeydown={repoKeydown} />
      {/if}
    </div>
    <div class="hz-pick-actions">
      {#if kind === 'folder'}
        <Button size="sm" disabled={browsing} onclick={browse} title="Pick a folder on this computer and add it">
          {#if browsing}<Spinner size={11} />{:else}<Icon name="folder-open" size={12} />{/if}Browse
        </Button>
      {/if}
      <Button variant="primary" size="sm" type="submit" class={busy ? 'is-busy' : ''} disabled={busy || (kind === 'folder' ? !folder.trim() : !repoInput.trim())}>
        {#if busy}<Spinner size={11} />{/if}{busy ? 'Adding…' : submitLabel}
      </Button>
      {#if repoOnly}{@render cancel()}{/if}
    </div>
    {#if kind === 'repo' && listOpen}
      <ul class="hz-repo-list" id={listId} role="listbox" aria-label="Repos you can add">
        {#each shownRepos as item, index (`${item.host}/${item.repo}`)}
          {@const parts = splitName(item.repo)}
          <!-- mousedown, not click: the input must not lose focus (and close the list) before the pick lands. -->
          <li id={`${uid}-opt-${index}`} role="option" aria-selected={index === active} class="hz-repo-opt" class:on={index === active}
            title={`${item.host}/${item.repo}${item.private ? ' (private)' : ''}${item.description ? `\n${item.description}` : ''}`}
            onmousedown={(event) => { event.preventDefault(); pickRepo(item); }} onmouseenter={() => (active = index)}>
            <span class="hz-repo-name"><span class="hz-repo-owner">{parts.owner}</span>{parts.name}</span>
            {#if item.private}<span class="hz-repo-tag">private</span>{/if}
            <span class="hz-repo-meta">{manyHosts ? item.host : ''}{manyHosts && item.description ? ' · ' : ''}{item.description ?? ''}</span>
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
  <!-- The hint of the kind showing: what the segment's tooltip says, for a reader who never hovers it. -->
  <p class="hz-pick-hint" id={hintId}>{kind === 'folder' ? folderHint : repoHint}</p>
  {#if formError}
    <p class="hz-pick-error" role="alert" title={formError}><Icon name="circle-alert" size={11} />{formError}</p>
  {/if}
</form>
