<script lang="ts" module>
import Segmented from '../ui/Segmented.svelte';
/** Numbers the ids of the forms on screen, so two open pickers never share one. */
let pickers = 0;
</script>

<script lang="ts">
import type { RepoSuggestion, RepoSuggestions, RepoTarget } from '@howlness/protocol';
import { tick } from 'svelte';
import { api } from '../api';
import { filterRepos, mergeRepos, REPO_SEARCH_MIN, REPO_SEARCH_PAUSE_MS, repoKey, repoSearchReady, serialQueue } from '../repoList';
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
 * choice. With `multi` the list stays open after a row is added (the row says "Added"), so several repos can be
 * clicked in a row; the form then closes only on Escape, a click outside, Cancel, or a typed add. With `pickMany`
 * a row is ticked instead and one "Add N repos" adds them all together. It is measured
 * by its own width, not the window's — the rail can be 190px — and under that the action folds under the field
 * instead of squeezing it to nothing.
 *
 * The list is the account's recent repos (loaded once, filtered by what is typed, so typing answers at once) plus
 * a GitHub search that starts at three characters and after a pause: search is the call GitHub limits hardest.
 */
let {
  onAdd,
  onCancel = null,
  initialKind = 'folder',
  submitLabel = 'Add',
  folderHint = 'Sessions run in the folder itself (no worktree), even when it is a git repo.',
  repoHint = "Sessions run in the app's own clone of this repo, or in a git worktree when you ask for one.",
  repoOnly = false,
  multi = false,
  isAdded = null,
  pickMany = false,
  onAddMany = null,
  autofocus = false,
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
  /**
   * Adding from the list keeps the form open, so `onAdd` must not close it: the form calls `onCancel` itself after a
   * typed or browsed add. Needs `onCancel`.
   */
  multi?: boolean;
  /** Repos the caller already has, shown as added in the list. */
  isAdded?: ((item: { host: string; repo: string }) => boolean) | null;
  /**
   * Clicking a row ticks it (it stays ticked while the list is searched again) and the action adds every ticked repo in
   * one go, then closes the form. Needs `onCancel`; `onAddMany` receives them all at once, else `onAdd` gets them one by one.
   */
  pickMany?: boolean;
  onAddMany?: ((targets: RepoTarget[]) => void | Promise<void>) | null;
  /** Puts the caret in the field when the form opens. */
  autofocus?: boolean;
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
/** The account's recent repos on the host being searched (all hosts when none is named): what typing filters at once. */
let recent = $state<RepoSuggestion[]>([]);
let recentNote = $state<string | null>(null);
let recentBusy = $state(false);
/** What GitHub's search answered for the text typed, once it paused. */
let found = $state<RepoSuggestion[]>([]);
let foundNote = $state<string | null>(null);
let foundBusy = $state(false);
/** The text `found` answers: while it differs from what is typed now, the old hits are only kept where they still fit. */
let foundFor = $state('');
let listOpen = $state(false);
/** The highlighted option by repo, so a list that changes under the pointer keeps the row the user is on. */
let activeKey = $state<string | null>(null);
/** Repos added from the list in this form, and the ones being added now (a row shows each). */
let addedKeys = $state<string[]>([]);
let pendingKeys = $state<string[]>([]);
/** With `pickMany`: the repos ticked so far, in the order they were ticked. */
let ticked = $state<RepoSuggestion[]>([]);
/** Adds go one at a time: a caller that works out its next list from the last answer must see that answer first. */
const inOrder = serialQueue();
/** The field of the kind showing, so switching kind puts the caret where typing goes. */
let field = $state<HTMLInputElement | null>(null);

const repoSearch = $derived(repoSearchOf(repoInput, store.app?.settings.hosts ?? []));
const searchHost = $derived(repoSearch.host);
const searchText = $derived(repoSearch.query);
/** The host the recent list was loaded for, so it is only asked again for another host or a reopened list. */
let recentHost: string | null = null;
let recentSeq = 0;
let foundSeq = 0;

// A picker that can only ask for a repo is opened to type in: its suggestions open with the focus.
$effect(() => {
  if (repoOnly || autofocus) void tick().then(() => field?.focus());
});

const done = (item: RepoSuggestion) => addedKeys.includes(repoKey(item)) || !!isAdded?.(item);
const isTicked = (item: RepoSuggestion) => ticked.some((other) => repoKey(other) === repoKey(item));
/** The ticked repos that are still to add (one may have been added elsewhere since it was ticked). */
const toAdd = $derived(pickMany && kind === 'repo' ? ticked.filter((item) => !done(item)) : []);
const sameHost = (item: RepoSuggestion) => !searchHost || item.host.toLowerCase() === searchHost;
/** The recent repos that fit the text, then what search found (all of it once it answers this text: GitHub also matches descriptions). */
const shownRepos = $derived(mergeRepos(
  filterRepos(recent.filter(sameHost), searchText),
  foundFor === searchText ? found.filter(sameHost) : filterRepos(found.filter(sameHost), searchText),
).slice(0, 30));
const active = $derived(activeKey ? shownRepos.findIndex((item) => repoKey(item) === activeKey) : -1);
/** One short line per host that could not answer; both lookups may say the same thing. */
const noteLines = $derived([...new Set([recentNote, foundNote].flatMap((note) => note?.split('\n') ?? []))]);
const lookingUp = $derived(recentBusy || foundBusy);

async function lookup(host: string, text: string): Promise<RepoSuggestions> {
  const params = new URLSearchParams({ q: text });
  if (host) params.set('host', host);
  try {
    return await api.get<RepoSuggestions>(`/api/repos?${params}`);
  } catch (error) {
    return { repos: [], note: error instanceof Error ? error.message : String(error) };
  }
}

/** Switching kind: the field and its own actions come and go, and the caret goes into the field that just appeared. */
function choose(next: 'folder' | 'repo') {
  if (next === kind) return;
  kind = next;
  formError = null;
  activeKey = null;
  // Repo mode opens its suggestions (that is what the lookups wait on); folder mode has none.
  listOpen = next === 'repo';
  void tick().then(() => field?.focus());
}

// The recent list: asked as the list opens (the engine keeps it a minute), again only when another host is named.
$effect(() => {
  if (kind !== 'repo' || !listOpen) {
    recentHost = null;
    recentBusy = false;
    return;
  }
  const host = searchHost;
  if (recentHost === host) return;
  recentHost = host;
  recent = [];
  const seq = ++recentSeq;
  recentBusy = true;
  void lookup(host, '').then((result) => {
    if (seq !== recentSeq) return;
    recent = result.repos;
    recentNote = result.note;
    recentBusy = false;
  });
});

// The search: from three characters, after a pause, and only the newest answer counts.
$effect(() => {
  const host = searchHost;
  const text = searchText;
  const seq = ++foundSeq;
  if (kind !== 'repo' || !listOpen || !repoSearchReady(text)) {
    found = [];
    foundNote = null;
    foundBusy = false;
    return;
  }
  foundBusy = true;
  const timer = setTimeout(async () => {
    const result = await lookup(host, text);
    if (seq !== foundSeq) return;
    found = result.repos;
    foundFor = text;
    foundNote = result.note;
    foundBusy = false;
  }, REPO_SEARCH_PAUSE_MS);
  return () => clearTimeout(timer);
});

/**
 * A row of the list is the answer. With `multi` it is added in place (one at a time, the row showing it) and the list
 * stays open; otherwise it fills the field and adds it, so choosing costs one click.
 */
function pickRepo(item: RepoSuggestion) {
  if (pickMany) {
    if (done(item)) return;
    activeKey = repoKey(item);
    formError = null;
    ticked = isTicked(item) ? ticked.filter((other) => repoKey(other) !== repoKey(item)) : [...ticked, item];
    return;
  }
  if (!multi) {
    repoInput = `${item.host}/${item.repo}`;
    listOpen = false;
    activeKey = null;
    void add();
    return;
  }
  const key = repoKey(item);
  if (done(item) || pendingKeys.includes(key)) return;
  activeKey = key;
  formError = null;
  pendingKeys = [...pendingKeys, key];
  inOrder(async () => { await onAdd({ kind: 'repo', host: item.host, repo: item.repo }); })
    .then(() => { addedKeys = [...addedKeys, key]; })
    .catch((error) => { formError = error instanceof Error ? error.message : String(error); })
    .finally(() => { pendingKeys = pendingKeys.filter((pending) => pending !== key); });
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
    const last = shownRepos.length - 1;
    const down = event.key === 'ArrowDown';
    const next = active < 0 ? (down ? 0 : last) : (active + (down ? 1 : -1) + shownRepos.length) % shownRepos.length;
    activeKey = repoKey(shownRepos[next]!);
    void tick().then(() => document.getElementById(`${uid}-opt-${next}`)?.scrollIntoView({ block: 'nearest' }));
  } else if (event.key === 'Enter' && listOpen && active >= 0 && shownRepos[active]) {
    // Enter on a highlighted row adds it (and keeps the row highlighted, with `multi`).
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
    if (toAdd.length) {
      const targets = toAdd.map((item): RepoTarget => ({ kind: 'repo', host: item.host, repo: item.repo }));
      await inOrder(async () => {
        if (onAddMany) await onAddMany(targets);
        else for (const one of targets) await onAdd(one);
      });
      ticked = [];
    } else {
      const picked = target(pickedFolder);
      await inOrder(async () => { await onAdd(picked); });
    }
    folder = '';
    repoInput = '';
    listOpen = false;
    if (multi || pickMany) onCancel?.();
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
      <Segmented size="sm" class="hz-add-kinds" label="What to pick" value={kind} onchange={choose}
        options={[{ value: 'folder', label: 'Folder', icon: 'folder', title: folderHint }, { value: 'repo', label: 'Repo', icon: 'git-branch', title: repoHint }]} />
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
          oninput={(event) => { repoInput = event.currentTarget.value; listOpen = true; activeKey = null; }}
          onkeydown={repoKeydown} />
      {/if}
    </div>
    <div class="hz-pick-actions">
      {#if kind === 'folder'}
        <Button size="sm" disabled={browsing} onclick={browse} title="Pick a folder on this computer and add it">
          {#if browsing}<Spinner size={11} />{:else}<Icon name="folder-open" size={12} />{/if}Browse
        </Button>
      {/if}
      <Button variant="primary" size="sm" type="submit" class={busy ? 'is-busy' : ''} disabled={busy || (toAdd.length ? false : kind === 'folder' ? !folder.trim() : !repoInput.trim())}>
        {#if busy}<Spinner size={11} />{/if}{busy ? 'Adding…' : toAdd.length ? `Add ${toAdd.length} ${toAdd.length === 1 ? 'repo' : 'repos'}` : submitLabel}
      </Button>
      {#if repoOnly}{@render cancel()}{/if}
    </div>
    {#if kind === 'repo' && listOpen}
      <!-- A press anywhere in the list (a scrollbar included) keeps the focus in the field, so the list stays open. -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <ul class="hz-repo-list" id={listId} role="listbox" aria-label="Repos you can add" aria-multiselectable={pickMany || undefined} onmousedown={(event) => event.preventDefault()}>
        {#each shownRepos as item, index (repoKey(item))}
          {@const parts = splitName(item.repo)}
          {@const added = done(item)}
          {@const pending = pendingKeys.includes(repoKey(item))}
          {@const on = pickMany && isTicked(item)}
          <!-- mousedown, not click: the input must not lose focus (and close the list) before the pick lands. -->
          <li id={`${uid}-opt-${index}`} role="option" aria-selected={pickMany ? on : index === active} aria-disabled={added || undefined} class="hz-repo-opt" class:on={index === active} class:ticked={on} class:added
            title={`${item.host}/${item.repo}${item.private ? ' (private)' : ''}${item.description ? `\n${item.description}` : ''}`}
            onmousedown={() => pickRepo(item)} onmouseenter={() => (activeKey = repoKey(item))}>
            {#if pickMany}<span class="hz-repo-box" aria-hidden="true">{#if on || added}<Icon name="check" size={10} />{/if}</span>{/if}            <span class="hz-repo-name"><span class="hz-repo-owner">{parts.owner}</span>{parts.name}</span>
            {#if item.private}<span class="hz-repo-tag">private</span>{/if}
            <span class="hz-repo-meta">{manyHosts ? item.host : ''}{manyHosts && item.description ? ' · ' : ''}{item.description ?? ''}</span>
            {#if added}<span class="hz-repo-state"><Icon name="check" size={11} />Added</span>
            {:else if pending}<span class="hz-repo-state"><Spinner size={10} />Adding…</span>{/if}
          </li>
        {/each}
        {#if lookingUp}
          <li class="hz-repo-note" role="presentation"><Spinner size={10} />Looking up repos…</li>
        {:else if shownRepos.length === 0 && noteLines.length === 0}
          <li class="hz-repo-note" role="presentation">{searchText.trim() && !repoSearchReady(searchText)
            ? `Keep typing: the search starts at ${REPO_SEARCH_MIN} characters. A pasted URL still works.`
            : searchText.trim() ? 'No matching repos. A pasted URL still works.' : 'Nothing to suggest yet. A pasted URL still works.'}</li>
        {/if}
        {#each noteLines as line (line)}
          <li class="hz-repo-note" role="presentation">{line}</li>
        {/each}
      </ul>
    {/if}
  </div>
  <!-- The hint of the kind showing: what the segment's tooltip says, for a reader who never hovers it. -->
  <p class="hz-pick-hint" id={hintId}>{kind === 'folder' ? folderHint : repoHint}</p>
  {#if formError}
    <p class="hz-pick-error" role="alert" title={formError}><Icon name="circle-alert" size={11} />{formError}</p>
  {/if}
</form>
