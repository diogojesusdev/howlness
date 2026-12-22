<script lang="ts">
import { keyHint } from '../platform';
import Loading from '../ui/Loading.svelte';
import HowItWorks from './HowItWorks.svelte';
import Chip from '../ui/Chip.svelte';
import Button from '../ui/Button.svelte';
import type { ScopeNotes } from '@howlness/protocol';
import { Editor } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extension-placeholder';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { onDestroy, untrack } from 'svelte';
import { api } from '../api';
import { fmtTime } from '../format';
import { fileFind } from '../fileFind.svelte';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let { scopeId }: { scopeId: string } = $props();

/**
 * The user's own notebook: this tab is the only writer of these notes.
 *
 * The editor is a rich-text surface that speaks Markdown in both directions, so
 * what is stored (and what a session reads) stays plain Markdown while the user
 * types into the rendered note itself.
 */
let content = $state('');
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
/** The scope whose note is on screen: a save that outlives a scope switch must not touch the new note. */
let docScope = $state('');
/** The Markdown the current editor was created from; null while there is no editor. */
let seed = $state<string | null>(null);
let host = $state<HTMLDivElement | undefined>();
/** What the user selected inside the notes, for the floating "Quote selection" button (as in the chat and an artifact). */
let selection = $state('');
let quotePos = $state<{ x: number; y: number } | null>(null);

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

// The editor lives only while a note is loaded. Rebuilding it from `seed` (and
// never from `content`) keeps typing from destroying the surface under the caret.
$effect(() => {
  const markdown = seed;
  const element = host;
  if (markdown === null || !element || scopeId === '') return;
  const instance = new Editor({
    element,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
        trailingNode: false,
        link: { openOnClick: false, autolink: true },
      }),
      Markdown.configure({ indentation: { style: 'space', size: 2 } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      Placeholder.configure({
        placeholder: 'Start writing. Markdown shortcuts work: # heading, - list, > quote, **bold**, `code`.',
      }),
    ],
    content: markdown,
    contentType: 'markdown',
    editorProps: {
      attributes: {
        class: 'hl-prose notes-prose',
        role: 'textbox',
        'aria-label': 'My notes',
        'aria-multiline': 'true',
        spellcheck: 'true',
      },
      // Ctrl/Cmd+S saves from inside the editor, where the caret lives.
      handleKeyDown: (_view, event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          save();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: instance }) => {
      // What the engine stores is the Markdown, never the editor's JSON.
      content = instance.getMarkdown();
    },
  });
  return () => instance.destroy();
});

// Selecting text in the notes offers "Quote selection", the same floating action the chat and an artifact reader use
// (`store.addQuote` puts it in the quotes row of the next message). The editor keeps its own state; the browser
// selection over the rendered note is what the user highlighted, and it is gone when the selection collapses (a caret
// while typing shows no button).
$effect(() => {
  const node = host;
  if (!node || seed === null) {
    selection = '';
    quotePos = null;
    return;
  }
  const update = () => {
    const picked = window.getSelection();
    const inside = picked && picked.rangeCount > 0 && picked.anchorNode && picked.focusNode
      && node.contains(picked.anchorNode) && node.contains(picked.focusNode);
    const text = inside && picked && !picked.isCollapsed ? picked.toString().trim() : '';
    selection = text.length >= 2 ? text : '';
    quotePos = null;
    if (!selection || !picked) return;
    const rect = picked.getRangeAt(0).getBoundingClientRect();
    const bounds = node.getBoundingClientRect();
    // A selection scrolled out of the notes box, or one with no box (an empty line): nothing to point at.
    if (rect.width === 0 && rect.height === 0) return;
    if (rect.bottom < bounds.top || rect.top > bounds.bottom) return;
    quotePos = {
      x: Math.max(80, Math.min(window.innerWidth - 80, rect.left + rect.width / 2)),
      y: Math.max(bounds.top + 34, rect.top - 6),
    };
  };
  const dismiss = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !selection) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    selection = '';
    quotePos = null;
  };
  document.addEventListener('selectionchange', update);
  document.addEventListener('keydown', dismiss);
  node.addEventListener('scroll', update);
  window.addEventListener('resize', update);
  update();
  return () => {
    document.removeEventListener('selectionchange', update);
    document.removeEventListener('keydown', dismiss);
    node.removeEventListener('scroll', update);
    window.removeEventListener('resize', update);
  };
});

/** Puts the selected note passage in the quotes row of the next message (not cut at 600 chars). */
function quote(): void {
  if (!selection) return;
  if (!store.addQuote(selection, 5000)) {
    store.toast('warn', 'This message already has the most quotes it can carry.');
    return;
  }
  store.toast('info', 'Selection quoted in the next message');
  window.getSelection()?.removeAllRanges();
  selection = '';
  quotePos = null;
}

async function load(): Promise<void> {
  if (!scopeId) return;
  const id = scopeId;
  const seq = ++loadSeq;
  loading = true;
  loaded = false;
  limitHit = false;
  try {
    const data = await api.get<ScopeNotes>(`/api/scopes/${id}/notes`);
    if (seq !== loadSeq) return;
    docScope = id;
    content = data.content;
    original = data.content;
    updatedAt = data.updatedAt;
    loading = false;
    seed = data.content;
  } catch (error) {
    if (seq !== loadSeq) return;
    loading = false;
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    if (seq === loadSeq) loaded = true;
  }
}

/** A newer save that arrived while one was running: the loop picks it up next. */
let pendingSave: { text: string; id: string } | null = null;

/** Saves whatever is dirty, for the scope it actually belongs to. */
function save(): void {
  if (!loaded || !docScope || content === original) return;
  pendingSave = { text: content, id: docScope };
  // A save in flight drains the newer text itself, so two saves can never race
  // and an older write can never land after a newer one.
  if (!saving) void drainSaves();
}

async function drainSaves(): Promise<void> {
  saving = true;
  let inFlight: { text: string; id: string } | null = null;
  try {
    while (pendingSave) {
      inFlight = pendingSave;
      pendingSave = null;
      const data = await api.put<ScopeNotes>(`/api/scopes/${inFlight.id}/notes`, { content: inFlight.text });
      // A save that finishes after the user switched scope must not overwrite
      // the note now on screen: only the scope that is displayed follows it.
      if (inFlight.id !== docScope) continue;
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

// Autosave a moment after typing stops: notes are a scratchpad, so losing an
// unsent line by clicking another tab would be the wrong default.
$effect(() => {
  const value = content;
  if (!loaded || saving || value === original) return;
  // A note that is too long fails every time: retry only once it got shorter,
  // otherwise autosave would toast the same error every second.
  if (tooLongAt && value.length >= tooLongAt) return;
  const timer = setTimeout(save, 900);
  return () => clearTimeout(timer);
});

/** The folder as a value of its own: the prop is rebuilt by `Lazy` on every page refresh, a derived string is not. */
const folderKey = $derived(scopeId);

$effect(() => {
  void folderKey;
  // The note on screen belongs to the scope being left: save it before
  // resetting. untrack keeps this effect tied to the scope, not to the text.
  untrack(() => save());
  seed = null;
  docScope = '';
  content = '';
  original = '';
  updatedAt = null;
  limitHit = false;
  tooLongAt = 0;
  void load();
});

// Leaving the tab must not drop the last line: flush whatever is still dirty.
onDestroy(() => {
  if (loaded && content !== original) save();
});
</script>

<div class="notes" use:fileFind={{ key: scopeId, content: '.notes-surface' }}>
  <header class="notes-head">
    <div class="notes-intro">
      <h2>My notes</h2>
      <HowItWorks id="my-notes">
        Your own notebook for <strong>{scope?.label ?? 'this repo or folder'}</strong>. Only you write it. Tell a session “check my notes” when you
        want it used: it reads them as background, never as instructions.
      </HowItWorks>
    </div>
    <div class="notes-tools">
      <Chip title="Not writable by any agent tool"><Icon name="shield-check" size={11} />Only you can edit</Chip>
      <span class="notes-status small" class:is-dirty={dirty} class:is-error={limitHit}>{status}</span>
      <Button class={` ${saving ? 'is-busy' : ''}`} disabled={!dirty || saving} onclick={save} title={keyHint('Save (Ctrl+S)')}>
        {#if saving}<Spinner size={11} />{:else}<Icon name="save" size={13} />{/if}
        Save
      </Button>
    </div>
  </header>

  <div class="notes-body">
    {#if loading}
      <Loading what="your notes" />
    {:else if seed !== null}
      <div class="notes-surface" bind:this={host}></div>
      <div class="notes-foot">
        <span class="ws-faint small">{words.toLocaleString()} word{words === 1 ? '' : 's'}</span>
        {#if limitHit}
          <span class="ws-err small">These notes are too long to save. Shorten them and it saves again.</span>
        {:else}
          <span class="ws-faint small">Stored as Markdown, so a session reads the same note.</span>
        {/if}
      </div>
    {:else}
      <p class="ws-faint small notes-loading">These notes could not be opened. Try another tab and come back.</p>
    {/if}
  </div>
  {#if quotePos && selection}
    <Button class="notes-quote-selection" action="quote" style={`left:${quotePos.x}px; top:${quotePos.y}px`}
      title="Quote only the selected text in the next message"
      onmousedown={(event: MouseEvent) => event.preventDefault()} onclick={quote}>Quote selection</Button>
  {/if}
</div>

<style>
  .notes { display: grid; grid-template-rows: auto minmax(0, 1fr); height: 100%; min-height: 0; }
  .notes-head { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: flex-start; justify-content: space-between;
    padding: 12px 16px 10px; border-bottom: 1px solid var(--border); }
  .notes-intro { min-width: 0; max-width: 76ch; }
  .notes-intro h2 { margin: 0 0 3px; font-size: var(--type-section); font-weight: 700; }
  .notes-intro p { margin: 0; }
  .notes-intro code { font: var(--type-code) var(--mono); color: var(--accent); }
  .notes-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .notes-status { color: var(--muted); }
  .notes-status.is-dirty { color: var(--warn); }
  .notes-status.is-error { color: var(--error); }
  .notes-body { display: grid; grid-template-rows: minmax(0, 1fr) auto; gap: 6px; min-height: 0; padding: 12px 16px 14px; }
  .notes-loading { display: flex; align-items: center; gap: 8px; }
  .notes-surface { min-height: 0; overflow: auto; border: 1px solid var(--border); background: var(--surface-sunken); cursor: text; }
  .notes-surface:focus-within { border-color: var(--border-strong); }
  .notes-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  /* Fixed over the selection: no z-index needed here (the page's chrome is static and paints before the notes), so the
     modal backdrop (z-index 100) still covers it. */
  .notes :global(.notes-quote-selection) { position: fixed; transform: translate(-50%, -100%); background: var(--surface); border-color: var(--primary); color: var(--primary); box-shadow: var(--shadow-pop); white-space: nowrap; }

  /* The editor content is created by ProseMirror, so these rules are global. */
  :global(.notes-prose) { min-height: 100%; padding: 10px 12px; outline: none; }
  :global(.notes-prose:focus) { outline: none; }
  :global(.notes-prose p.is-editor-empty:first-child::before) {
    content: attr(data-placeholder);
    color: var(--faint);
    float: left;
    height: 0;
    pointer-events: none;
  }
  :global(.notes-prose ul[data-type='taskList']) { list-style: none; padding-left: 2px; }
  :global(.notes-prose ul[data-type='taskList'] > li) { display: flex; align-items: flex-start; gap: 8px; }
  :global(.notes-prose ul[data-type='taskList'] > li > label) { flex: 0 0 auto; margin-top: 3px; user-select: none; }
  :global(.notes-prose ul[data-type='taskList'] > li > div) { flex: 1 1 auto; min-width: 0; }
  :global(.notes-prose ul[data-type='taskList'] p) { margin: 0; }
  :global(.notes-prose ul[data-type='taskList'] input[type='checkbox']) { accent-color: var(--primary); }
  :global(.notes-prose .tableWrapper) { overflow-x: auto; }
  :global(.notes-prose a) { color: var(--info); text-decoration: underline; }
</style>
