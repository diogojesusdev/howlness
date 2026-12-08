<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import Markdown from '../components/Markdown.svelte';
import Spinner from '../components/Spinner.svelte';
import { openspec, saveArtifact } from './openspec.svelte';

/**
 * One file of an OpenSpec root, shown rendered (or through `children`, for
 * tasks and deltas) with an Edit toggle. A save quotes the etag the editor
 * started from; when the file changed on disk meanwhile the engine refuses
 * and the user chooses: reload theirs away, or overwrite.
 */
let {
  doc,
  children,
  scopeId,
  onConflict,
}: {
  doc: { path: string; text: string; etag: string; editable: boolean };
  children?: Snippet;
  /** Save in this scope (views outside the OpenSpec tab); without it the tab's client saves. */
  scopeId?: string;
  /** Reload the document after a conflict (with `scopeId`). */
  onConflict?: () => Promise<void> | void;
} = $props();

let editing = $state(false);
let draft = $state('');
let baseEtag = $state('');
let saving = $state(false);
let error = $state<string | null>(null);
let conflict = $state(false);

const dirty = $derived(editing && draft !== doc.text);
const isMarkdown = $derived(/\.md$/i.test(doc.path));

// A file replaced on disk (or another file opened) while not editing shows the new text.
$effect(() => {
  void doc.path;
  void doc.etag;
  if (!editing) {
    error = null;
    conflict = false;
  }
});

function startEdit() {
  draft = doc.text;
  baseEtag = doc.etag;
  error = null;
  conflict = false;
  editing = true;
}

function cancel() {
  editing = false;
  error = null;
  conflict = false;
}

async function save(force = false) {
  saving = true;
  error = null;
  try {
    if (scopeId) await saveArtifact(scopeId, doc.path, draft, baseEtag, force);
    else await openspec.save(doc.path, draft, baseEtag, force);
    editing = false;
    conflict = false;
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    conflict = /changed on disk/i.test(text);
    error = text;
    // Load the version on disk so "load theirs" shows what is really there.
    if (conflict) await (scopeId ? onConflict?.() : openspec.refresh());
  } finally {
    saving = false;
  }
}

function reloadTheirs() {
  draft = doc.text;
  baseEtag = doc.etag;
  conflict = false;
  error = null;
}
</script>

<section class="os-doc">
  <header class="os-doc-head">
    <code class="os-doc-path" title={doc.path}>{doc.path}</code>
    {#if dirty}<span class="ws-faint small">unsaved</span>{/if}
    <span class="grow"></span>
    {#if editing}
      <button type="button" class="ws-btn-small" onclick={cancel} disabled={saving}>Cancel</button>
      <button type="button" class="ws-btn-small" class:is-busy={saving} onclick={() => save(false)} disabled={saving || !dirty}>
        {#if saving}<Spinner size={11} />{:else}<Icon name="save" size={12} />{/if}Save
      </button>
    {:else if doc.editable}
      <button type="button" class="ws-btn-small" onclick={startEdit} title="Edit the file as text"><Icon name="pencil" size={12} />Edit</button>
    {/if}
  </header>
  {#if error}
    <div class="os-banner" class:warn={conflict} class:err={!conflict} role="alert">
      <span>{error}</span>
      {#if conflict}
        <span class="os-banner-actions">
          <button type="button" class="ws-btn-small" onclick={reloadTheirs}>Discard mine and load theirs</button>
          <button type="button" class="ws-btn-small" onclick={() => save(true)} disabled={saving}>Overwrite with mine</button>
        </span>
      {/if}
    </div>
  {/if}
  {#if editing}
    <textarea class="hl-file-editor os-editor" bind:value={draft} spellcheck="false" aria-label={`Edit ${doc.path}`}></textarea>
  {:else if children}
    {@render children()}
  {:else if isMarkdown}
    <Markdown text={doc.text} />
  {:else}
    <pre class="os-raw">{doc.text}</pre>
  {/if}
</section>
