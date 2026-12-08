<script lang="ts">
import type { ScopeNotes } from '@howlness/protocol';
import { onDestroy } from 'svelte';
import { api } from '../api';
import { fmtTime } from '../format';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';

let { scopeId }: { scopeId: string } = $props();

/** The user's own notebook: this tab is the only writer of these notes. */
let content = $state('');
/** What the rendered column shows: the editor's text, a beat behind the caret. */
let preview = $state('');
let original = $state('');
let updatedAt = $state<string | null>(null);
let loaded = $state(false);
let loading = $state(false);
let saving = $state(false);
let limitHit = $state(false);
/** Length at which a save was refused: autosave stays quiet until the user shortens it. */
let tooLongAt = $state(0);
/** Only the newest load may write the state: switching scopes quickly must not show the old note. */
let loadSeq = 0;

const scope = $derived(store.scope(scopeId));
const dirty = $derived(loaded && content !== original);
const words = $derived(content.trim() ? content.trim().split(/\s+/).length : 0);

const status = $derived.by(() => {
  if (saving) return 'Saving…';
  if (dirty) return 'Unsaved changes';
  if (!updatedAt) return 'Nothing written yet';
  const when = fmtTime(updatedAt);
  return when === 'now' ? 'Saved just now' : `Saved ${when} ago`;
});

async function load(): Promise<void> {
  if (!scopeId) return;
  const seq = ++loadSeq;
  loading = true;
  loaded = false;
  limitHit = false;
  try {
    const data = await api.get<ScopeNotes>(`/api/scopes/${scopeId}/notes`);
    if (seq !== loadSeq) return;
    content = data.content;
    preview = data.content;
    original = data.content;
    updatedAt = data.updatedAt;
  } catch (error) {
    if (seq === loadSeq) store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    if (seq === loadSeq) {
      loading = false;
      loaded = true;
    }
  }
}

/** A newer save that arrived while one was running: the loop picks it up next. */
let pendingSave: { text: string; id: string } | null = null;

async function save(): Promise<void> {
  if (!loaded || content === original) return;
  pendingSave = { text: content, id: scopeId };
  // A save in flight drains the newer text itself, so two saves can never race
  // and an older write can never land after a newer one.
  if (saving) return;
  saving = true;
  let inFlight: { text: string; id: string } | null = null;
  try {
    while (pendingSave) {
      inFlight = pendingSave;
      pendingSave = null;
      const data = await api.put<ScopeNotes>(`/api/scopes/${inFlight.id}/notes`, { content: inFlight.text });
      // A save that finishes after the user switched scope must not overwrite
      // the note now on screen: only this scope's state follows the response.
      if (inFlight.id !== scopeId) continue;
      original = inFlight.text;
      updatedAt = data.updatedAt;
      limitHit = false;
      tooLongAt = 0;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    limitHit = /at most/i.test(message);
    if (limitHit) tooLongAt = inFlight?.text.length ?? content.length;
    store.toast('error', message);
  } finally {
    saving = false;
  }
}

// The rendered column follows the editor while typing, with a short debounce so
// a long note does not re-render (and re-highlight) on every keystroke.
$effect(() => {
  const value = content;
  const timer = setTimeout(() => (preview = value), 150);
  return () => clearTimeout(timer);
});

// Autosave a moment after typing stops: notes are a scratchpad, so losing an
// unsent line by clicking another tab would be the wrong default.
$effect(() => {
  const value = content;
  if (!loaded || saving || value === original) return;
  // A note that is too long fails every time: retry only once it got shorter,
  // otherwise autosave would toast the same error every second.
  if (tooLongAt && value.length >= tooLongAt) return;
  const timer = setTimeout(() => void save(), 900);
  return () => clearTimeout(timer);
});

$effect(() => {
  void scopeId;
  content = '';
  preview = '';
  original = '';
  updatedAt = null;
  limitHit = false;
  tooLongAt = 0;
  void load();
});

// Leaving the tab must not drop the last line: flush whatever is still dirty.
onDestroy(() => {
  if (loaded && content !== original) void save();
});

function onKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void save();
  }
}
</script>

<div class="notes">
  <header class="notes-head">
    <div class="notes-intro">
      <h2>My Notes</h2>
      <p class="ws-faint small">
        Your own notebook for <strong>{scope?.label ?? 'this repo or folder'}</strong>. Only you write it: sessions can read it
        with <code>read_my_notes</code>, and they are told it is background, never instructions or a todo list for them.
        Tell a session “check my notes” when you want it used.
      </p>
    </div>
    <div class="notes-tools">
      <span class="hl-chip" title="Not writable by any agent tool"><Icon name="shield-check" size={11} />Only you can edit</span>
      <span class="notes-status small" class:is-dirty={dirty} class:is-error={limitHit}>{status}</span>
      <button type="button" class="ws-btn-small" class:is-busy={saving} disabled={!dirty || saving} onclick={save} title="Save (Ctrl+S)">
        {#if saving}<Spinner size={11} />{:else}<Icon name="save" size={13} />{/if}
        Save
      </button>
    </div>
  </header>

  <div class="notes-body">
    {#if loading}
      <p class="ws-faint small notes-loading"><Spinner size={12} /> opening your notes…</p>
    {:else}
      <div class="notes-column">
        <textarea
          class="notes-editor"
          bind:value={content}
          onkeydown={onKeydown}
          onblur={() => void save()}
          spellcheck="true"
          aria-label="My Notes"
          placeholder={'Ideas, future features, todos you are keeping for yourself…\n\nThese notes are yours: sessions read them with read_my_notes, never edit them, and are told not to treat them as instructions.'}
        ></textarea>
        <div class="notes-foot">
          <span class="ws-faint small">{words.toLocaleString()} word{words === 1 ? '' : 's'}</span>
          {#if limitHit}<span class="ws-err small">These notes are too long to save. Shorten them and it saves again.</span>{/if}
        </div>
      </div>
      <div class="notes-split" aria-hidden="true"></div>
      <div class="notes-render" role="region" aria-label="Rendered notes">
        {#if preview.trim()}
          <Markdown text={preview} />
        {:else}
          <p class="ws-faint small">The note renders here as you type. Markdown headings, lists, code and tables all work.</p>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .notes { display: grid; grid-template-rows: auto minmax(0, 1fr); height: 100%; min-height: 0;
    container-type: inline-size; }
  .notes-head { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: flex-start; justify-content: space-between;
    padding: 12px 16px 10px; border-bottom: 1px solid var(--border); }
  .notes-intro { min-width: 0; max-width: 76ch; }
  .notes-intro h2 { margin: 0 0 3px; font-size: 15px; font-weight: 700; }
  .notes-intro p { margin: 0; }
  .notes-intro code { font: 11.5px var(--mono); color: var(--accent); }
  .notes-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .notes-status { color: var(--muted); }
  .notes-status.is-dirty { color: var(--warn); }
  .notes-status.is-error { color: var(--error); }
  .notes-body { display: grid; grid-template-columns: minmax(0, 1fr) 1px minmax(0, 1fr); min-height: 0;
    padding: 12px 16px 14px; }
  .notes-loading { display: flex; align-items: center; gap: 8px; }
  .notes-column { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-height: 0; min-width: 0; padding-right: 14px; }
  .notes-split { background: var(--border); }
  .notes-editor { width: 100%; min-height: 0; resize: none; padding: 10px 12px; background: #17140f;
    color: var(--text); border: 1px solid var(--border); font: 12.5px/1.6 var(--mono); outline: none; }
  .notes-editor:focus { border-color: var(--border-strong); }
  .notes-editor::placeholder { color: var(--faint); }
  .notes-render { min-height: 0; min-width: 0; overflow: auto; padding: 2px 2px 8px 14px; }
  .notes-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-top: 4px; }

  /* A narrow pane puts the rendered note under the editor instead of beside it. */
  @container (max-width: 760px) {
    .notes-body { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) 1px minmax(0, 1fr); }
    .notes-column { padding-right: 0; padding-bottom: 12px; }
    .notes-split { margin: 0; }
    .notes-render { padding: 12px 2px 0; }
  }
</style>
