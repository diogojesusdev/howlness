<script lang="ts">
import Button from '../ui/Button.svelte';
import type { Snippet } from 'svelte';
import { untrack } from 'svelte';
import Icon from '../components/Icon.svelte';
import CodeEditor from '../components/CodeEditor.svelte';
import Markdown from '../components/Markdown.svelte';
import MarkdownSurface from '../components/MarkdownSurface.svelte';
import Spinner from '../components/Spinner.svelte';
import { fileLanguage } from '../fileTypes';
import { fileFind } from '../fileFind.svelte';
import { lineRange } from '../fileQuote';
import { keepFormatting } from './keepFormatting';
import { openspec, saveArtifact } from './openspec.svelte';

/**
 * One file of an OpenSpec root, on one surface that is both the viewer and the
 * editor: a Markdown file is edited where it is rendered (WYSIWYG), any other
 * text file in place as text. `children` (a delta's diff) is a second view next
 * to the document. A save writes back only the lines the user changed
 * (`keepFormatting`), so the editor's Markdown style does not reformat the
 * rest of the file. It quotes the etag the edit started from; when the file
 * changed on disk meanwhile the engine refuses and the user chooses: load
 * theirs, or overwrite. A reload of the file while there are unsaved edits
 * never replaces them.
 */
let {
  doc,
  children,
  scopeId,
  onConflict,
  onDirty,
  saver,
  actions,
  onPick,
  markdown,
}: {
  doc: { path: string; text: string; etag: string; editable: boolean };
  children?: Snippet;
  /** Save in this scope (views outside the OpenSpec tab); without it the tab's client saves. */
  scopeId?: string;
  /** Reload the document after a conflict (with `scopeId`). */
  onConflict?: () => Promise<void> | void;
  /** Unsaved edits appeared or went away. */
  onDirty?: (dirty: boolean) => void;
  /** Saves somewhere other than an OpenSpec root (the Files tab, the runbook). */
  saver?: (text: string, etag: string, force: boolean) => Promise<{ etag: string }>;
  /** Extra buttons in the header. */
  actions?: Snippet;
  /** Lines selected in the code editor (null when none), with the text being edited. */
  onPick?: (range: { start: number; end: number } | null, text: string) => void;
  /** Whether the text is Markdown, for a document whose `path` is only a title (the runbook); by default its extension says. */
  markdown?: boolean;
} = $props();
let codeBox = $state<HTMLTextAreaElement | null>(null);

const isMarkdown = $derived(markdown ?? /\.md$/i.test(doc.path));
const same = (a: string, b: string) => a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');

/** What the surface was built from, and a counter that rebuilds it. */
let seed = $state(untrack(() => doc.text));
let version = $state(0);
/** The seed as the editor writes it (null until the surface is ready). */
let baseline = $state<string | null>(untrack(() => ((markdown ?? /\.md$/i.test(doc.path)) ? null : doc.text)));
let draft = $state<string | null>(null);
let baseEtag = $state(untrack(() => doc.etag));
let shownPath = untrack(() => doc.path);
/** The last text known to be on disk (loaded or saved by us), to tell our own save's echo from someone else's change. */
let known = untrack(() => doc.text);
let saving = $state(false);
let error = $state<string | null>(null);
let conflict = $state(false);
/** The file changed on disk while there were unsaved edits. */
let external = $state(false);
let view = $state<'diff' | 'doc'>('diff');

const dirty = $derived(draft !== null && baseline !== null && draft !== baseline);

function reseed(text: string, etag: string) {
  seed = text;
  known = text;
  baseEtag = etag;
  draft = null;
  baseline = isMarkdown ? null : text;
  external = false;
  conflict = false;
  error = null;
  version += 1;
}

// A file reloaded from disk: our own save's echo changes nothing, someone else's change
// is loaded when nothing is unsaved, and is only flagged when something is.
$effect(() => {
  const path = doc.path;
  const text = doc.text;
  const etag = doc.etag;
  untrack(() => {
    if (path !== shownPath) {
      shownPath = path;
      reseed(text, etag);
      return;
    }
    if (etag === baseEtag) return;
    if (same(text, known)) {
      baseEtag = etag;
      known = text;
    } else if (!dirty) {
      reseed(text, etag);
    } else {
      external = true;
    }
  });
});

$effect(() => {
  const value = dirty;
  untrack(() => onDirty?.(value));
});

async function save(force = false) {
  const edited = draft;
  if (edited === null || baseline === null || saving || (!force && !dirty)) return;
  // The editor's Markdown only where the user edited; the rest of the file stays as it was written.
  const text = isMarkdown ? keepFormatting(known, baseline, edited) : edited;
  saving = true;
  error = null;
  try {
    const result = saver ? await saver(text, baseEtag, force) : scopeId ? await saveArtifact(scopeId, doc.path, text, baseEtag, force) : await openspec.save(doc.path, text, baseEtag, force);
    known = text;
    baseline = edited;
    baseEtag = result.etag;
    conflict = false;
    external = false;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    conflict = /changed on disk/i.test(message);
    error = message;
    // Load the version on disk so "load theirs" shows what is really there.
    if (conflict) await (onConflict ? onConflict() : openspec.refresh());
  } finally {
    saving = false;
  }
}
</script>

<section class="os-doc" use:fileFind={{ key: doc.path }}>
  <header class="os-doc-head">
    <code class="os-doc-path" title={doc.path}>{doc.path}</code>
    {#if children}
      <div class="ws-seg" role="group" aria-label="View">
        <button type="button" aria-pressed={view === 'diff'} onclick={() => (view = 'diff')}>Diff</button>
        <button type="button" aria-pressed={view === 'doc'} onclick={() => (view = 'doc')}>Editor</button>
      </div>
    {/if}
    <span class="grow"></span>
    {@render actions?.()}
    {#if doc.editable}
      {#if dirty}<span class="os-doc-state warn">unsaved</span>{:else if !saving}<span class="os-doc-state" title="Type in the document to edit it">editable · Ctrl+S saves</span>{/if}
      {#if dirty}
        <Button disabled={saving} onclick={() => reseed(doc.text, doc.etag)} title="Throw away the unsaved edits">Discard</Button>
      {/if}
      <Button class={` ${saving ? 'is-busy' : ''}`} onclick={() => void save(false)} disabled={saving || !dirty} title="Save (Ctrl+S)">
        {#if saving}<Spinner size={11} />{:else}<Icon name="save" size={12} />{/if}Save
      </Button>
    {/if}
  </header>
  {#if error}
    <div class="os-banner" class:warn={conflict} class:err={!conflict} role="alert">
      <span>{error}</span>
      {#if conflict}
        <span class="os-banner-actions">
          <Button onclick={() => reseed(doc.text, doc.etag)}>Discard mine and load theirs</Button>
          <Button onclick={() => void save(true)} disabled={saving}>Overwrite with mine</Button>
        </span>
      {/if}
    </div>
  {:else if external}
    <div class="os-banner warn" role="status">
      <span>The file changed on disk while you were editing.</span>
      <span class="os-banner-actions">
        <Button onclick={() => reseed(doc.text, doc.etag)}>Load theirs</Button>
      </span>
    </div>
  {/if}
  {#if children && view === 'diff'}
    {@render children()}
  {:else if isMarkdown && doc.editable}
    <MarkdownSurface text={seed} {version} label={`Edit ${doc.path}`} onChange={(markdown) => (draft = markdown)}
      onReady={(markdown) => (baseline = markdown)} onSave={() => void save()} />
  {:else if isMarkdown}
    <Markdown text={doc.text} />
  {:else if doc.editable}
    {#key version}
      <CodeEditor class="os-code" value={draft ?? seed} lang={fileLanguage(doc.path)} bind:element={codeBox} label={`Edit ${doc.path}`}
        oninput={(value) => (draft = value)} onsave={() => void save()}
        onselect={() => { const node = codeBox; onPick?.(node && node.selectionStart !== node.selectionEnd ? lineRange(node.value, node.selectionStart, node.selectionEnd) : null, node?.value ?? ''); }} />
    {/key}
  {:else}
    <pre class="os-raw">{doc.text}</pre>
  {/if}
</section>
