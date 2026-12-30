<script lang="ts">
import { keyHint } from '../platform';
import Loading from '../ui/Loading.svelte';
import { confirmAction, confirmDiscard } from '../ui/confirm.svelte';
import Button from '../ui/Button.svelte';
import type { ArtifactContent, RepoArtifact } from '@howlness/protocol';
import { api } from '../api';
import { canEdit, isConflict, sameText } from '../editing';
import { artifactQuote, artifactSelectionQuote } from '../fileQuote';
import { fileFind } from '../fileFind.svelte';
import { fmtTime } from '../format';
import type { IconName } from '../icons';
import { buildCanvasContext, handleCanvasMessage, isCanvasRequest, isScopeEvent, type CanvasStoreDeps } from '../canvasBridge';
import { progressView } from '../openspec/progress.svelte';
import { store } from '../store.svelte';
import { scopeViewAllowed } from '../noWorkspace';
import CodeEditor from './CodeEditor.svelte';
import Icon from './Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import QuoteSelectionBar from './QuoteSelectionBar.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';

/**
 * One artifact of the repo's collection, read, edited, quoted or deleted. Used by the repo's Artifacts tab and by the
 * session's side panel. Images and HTML are shown from a signed preview URL: HTML runs in a sandboxed frame with no
 * access to howlness or the machine.
 */
let {
  scopeId,
  artifact,
  compact = false,
  onRead,
}: {
  scopeId: string;
  artifact: RepoArtifact;
  /** The narrow side panel: offers "open in the Artifacts tab". */
  compact?: boolean;
  /** A version of the artifact was shown (for the "new" dots). */
  onRead?: (artifact: RepoArtifact) => void;
} = $props();

let detail = $state<ArtifactContent | null>(null);
let loading = $state(false);
let failed = $state<string | null>(null);
let removing = $state(false);
let copied = $state(false);
let source = $state(false);
let selection = $state('');
let quotePos = $state<{ x: number; y: number } | null>(null);
let body = $state<HTMLElement | null>(null);
let frameEl = $state<HTMLIFrameElement | null>(null);
let frameReloadNonce = $state(0);

let editing = $state(false);
let draft = $state('');
let baseline = $state('');
let baseEtag = $state('');
let saving = $state(false);
let saveError = $state<string | null>(null);
let conflict = $state(false);
const dirty = $derived(editing && draft !== baseline);
/** Someone else saved a new version while the editor was open. */
const external = $derived(editing && artifact.etag !== baseEtag && !!detail && !sameText(detail.content, baseline));
const isText = $derived(artifact.kind === 'markdown' || artifact.kind === 'text' || artifact.kind === 'html');
const previewSrc = $derived.by(() => {
  if (!detail?.previewUrl) return '';
  const params: string[] = [];
  if (artifact.kind === 'html') params.push('canvas=1');
  if (frameReloadNonce) params.push(`v=${frameReloadNonce}`);
  const sep = detail.previewUrl.includes('?') ? '&' : '?';
  return `${api.base}${detail.previewUrl}${params.length ? `${sep}${params.join('&')}` : ''}`;
});

const KIND_ICON: Record<RepoArtifact['kind'], IconName> = { markdown: 'file-text', text: 'file-code', html: 'globe', image: 'image', file: 'file' };
const KIND_LABEL: Record<RepoArtifact['kind'], string> = { markdown: 'Markdown', text: 'Text', html: 'HTML canvas', image: 'Image', file: 'File' };

function editorLine(item: RepoArtifact): string {
  const who = item.lastEditor.by === 'user' ? 'you' : item.lastEditor.sessionTitle ? `AI in “${item.lastEditor.sessionTitle}”` : 'AI';
  return `${item.lastEditor.by === 'user' ? 'edited' : 'written'} by ${who} · ${fmtTime(item.lastEditor.at)}`;
}

// A different artifact starts clean: nothing is being edited, the source view is off.
let shownId: string | null = null;
$effect(() => {
  const id = artifact.id;
  if (id === shownId) return;
  shownId = id;
  stopEditing();
  source = false;
  selection = '';
  quotePos = null;
  detail = null;
});

// Read it again whenever it changes (a new etag); an open editor keeps the user's text and shows a notice instead.
let readToken = 0;
$effect(() => {
  const id = artifact.id;
  void artifact.etag;
  const scope = scopeId;
  const token = (readToken += 1);
  loading = detail?.artifact.id !== id;
  failed = null;
  void store.readArtifact(scope, id).then(
    (data) => {
      if (token !== readToken) return;
      detail = data;
      loading = false;
      onRead?.(data.artifact);
    },
    (error) => {
      if (token !== readToken) return;
      loading = false;
      detail = null;
      failed = error instanceof Error ? error.message : String(error);
    },
  );
});

// What the user selected inside the reader, for "Quote selection".
$effect(() => {
  const node = body;
  // A canvas reports its own selection (below); the page's selection must not clear it.
  const framed = artifact.kind === 'html' && !source;
  if (!node || editing) {
    selection = '';
    quotePos = null;
    return;
  }
  const update = () => {
    const picked = window.getSelection();
    const inside = picked && picked.rangeCount > 0 && node.contains(picked.anchorNode) && node.contains(picked.focusNode);
    if (framed && !inside) return;
    selection = inside ? picked.toString().trim() : '';
    quotePos = null;
    if (!selection || !picked) return;
    const rect = picked.getRangeAt(0).getBoundingClientRect();
    const bounds = node.getBoundingClientRect();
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
  return () => {
    document.removeEventListener('selectionchange', update);
    document.removeEventListener('keydown', dismiss);
    node.removeEventListener('scroll', update);
    window.removeEventListener('resize', update);
  };
});

// Dual-channel bridge between an HTML canvas iframe and Howlness (RPC + live WebSocket event stream).
$effect(() => {
  const frame = frameEl;
  const scope = scopeId;
  const currentArtifact = artifact;
  if (!frame || currentArtifact.kind !== 'html') return;

  const canvasHost: CanvasStoreDeps = Object.assign(store, {
    chooseChange: (sId: string, change: string) => progressView.choose(sId, change),
  });

  const onMessage = (event: MessageEvent) => {
    if (!frame.contentWindow || event.source !== frame.contentWindow) return;
    const picked = event.data as { __howlness?: unknown; text?: unknown; x?: unknown; y?: unknown } | null;
    if (picked?.__howlness === 'selection') {
      const box = frame.getBoundingClientRect();
      selection = typeof picked.text === 'string' ? picked.text : '';
      quotePos = selection ? {
        x: Math.max(80, Math.min(window.innerWidth - 80, box.left + Number(picked.x || 0))),
        y: Math.max(box.top + 34, Math.min(box.bottom, box.top + Number(picked.y || 0) - 6)),
      } : null;
      return;
    }
    if (!isCanvasRequest(event.data)) return;
    void handleCanvasMessage(canvasHost, scope, currentArtifact, event.data).then((response) => {
      try {
        frame.contentWindow?.postMessage(response, '*');
      } catch {
        // Frame unloaded before response settled.
      }
    });
  };
  window.addEventListener('message', onMessage);

  const unsubscribeEvents = store.onEvent((event) => {
    const win = frame.contentWindow;
    if (!win) return;
    const sessionIds = new Set((store.app?.sessions ?? []).filter((s) => s.scopeId === scope).map((s) => s.id));
    if (!isScopeEvent(event, scope, sessionIds)) return;
    try {
      win.postMessage({ __howlness: 'host', type: 'event', event }, '*');
    } catch {
      // Frame unloaded.
    }
  });

  return () => {
    window.removeEventListener('message', onMessage);
    unsubscribeEvents();
  };
});

// Keep the canvas iframe's reactive context in sync when the active session or workspace state changes.
$effect(() => {
  const frame = frameEl;
  if (!frame?.contentWindow || artifact.kind !== 'html') return;
  const context = buildCanvasContext(store, scopeId, artifact);
  try {
    frame.contentWindow.postMessage({ __howlness: 'host', type: 'context', context }, '*');
  } catch {
    // Frame not ready yet.
  }
});

function stopEditing(): void {
  editing = false;
  draft = '';
  baseline = '';
  baseEtag = '';
  saveError = null;
  conflict = false;
}

function startEditing(): void {
  if (!detail || !canEdit(detail)) return;
  draft = detail.content;
  baseline = detail.content;
  baseEtag = detail.etag ?? '';
  saveError = null;
  conflict = false;
  editing = true;
}

async function cancelEditing(): Promise<void> {
  if (dirty && !(await confirmDiscard())) return;
  stopEditing();
}

/** Throw the edits away and edit the current version. */
async function loadTheirs(): Promise<void> {
  try {
    const data = await store.readArtifact(scopeId, artifact.id);
    detail = data;
    if (!canEdit(data)) {
      stopEditing();
      return;
    }
    startEditing();
  } catch (error) {
    saveError = error instanceof Error ? error.message : String(error);
  }
}

async function save(force = false): Promise<void> {
  if (!editing || saving || (!force && !dirty)) return;
  const id = artifact.id;
  const text = draft;
  saving = true;
  saveError = null;
  try {
    const data = await store.saveArtifact(scopeId, id, text, baseEtag, force);
    if (artifact.id !== id) return;
    detail = data;
    baseline = text;
    baseEtag = data.etag ?? '';
    conflict = false;
    store.toast('info', `Saved “${data.artifact.title}”`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    conflict = isConflict(message);
    saveError = message;
  } finally {
    saving = false;
  }
}

async function copy(): Promise<void> {
  if (!detail) return;
  try {
    await navigator.clipboard?.writeText(detail.content);
    copied = true;
    setTimeout(() => (copied = false), 1600);
  } catch {
    store.toast('warn', 'The clipboard is not available here');
  }
}

/** Quotes the selected text (or, with none, the whole artifact) in the next message, with the user's note on it. */
function quote(picked = selection, note = ''): void {
  const text = picked
    ? artifactSelectionQuote(artifact, picked)
    : artifactQuote(artifact);
  if (!store.addQuote(text, 5000, note ? { note } : {})) {
    store.toast('warn', 'This message already has the most quotes it can carry.');
    return;
  }
  const what = picked ? 'Selection' : `“${artifact.title}”`;
  store.toast('info', note ? `${what} and your note quoted in the next message` : `${what} quoted in the next message`);
  if (picked) window.getSelection()?.removeAllRanges();
  selection = '';
  quotePos = null;
}

async function remove(): Promise<void> {
  const where = artifact.sessionId && !artifact.orphan ? ' Sessions that link to it will see that it was deleted.' : '';
  if (!(await confirmAction({
    title: `Delete “${artifact.title}”?`,
    body: `It is removed from howlness and cannot be brought back${dirty ? ', with the edits you have not saved' : ''}.${where}`,
    action: 'Delete artifact',
    tone: 'danger',
  }))) return;
  removing = true;
  try {
    await store.deleteArtifact(scopeId, artifact.id);
    stopEditing();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    removing = false;
  }
}

function openInTab(): void {
  store.pendingArtifact = { id: artifact.id, panel: false };
  store.scopeView = 'repoArtifacts';
}
</script>

<section class="av" aria-label={`Artifact ${artifact.title}`} use:fileFind={{ key: artifact.id, content: '.av-body', onopen: () => { if (artifact.kind === 'html') source = true; } }}>
  <div class="av-head">
    <span class="av-ico" aria-hidden="true"><Icon name={KIND_ICON[artifact.kind]} size={15} /></span>
    <div class="av-title">
      <h4 title={artifact.title}>{artifact.title}{#if dirty}<span class="av-dirty" title="Unsaved edits"> ●</span>{/if}</h4>
      <span class="av-sub">
        {KIND_LABEL[artifact.kind]}
        · {editorLine(artifact)}
        {#if artifact.orphan}<span class="av-badge" title="The session that published it was deleted">orphan</span>
        {:else if artifact.sessionTitle && !compact}· from “{artifact.sessionTitle}”{/if}
      </span>
    </div>
    <div class="av-actions">
      {#if editing}
        <span class="av-edit-state" class:warn={dirty}>{dirty ? 'unsaved' : 'editing'} · {keyHint('Ctrl+S')}</span>
        <Button class={` ${saving ? 'is-busy' : ''}`} disabled={saving || !dirty} title={keyHint('Save (Ctrl+S)')} onclick={() => void save()}>
          {#if saving}<Spinner size={11} />{:else}<Icon name="save" size={12} />{/if}Save
        </Button>
        <Button disabled={saving} title={dirty ? 'Throw the edits away (Escape)' : 'Back to reading (Escape)'} onclick={cancelEditing}>
          {dirty ? 'Cancel' : 'Done'}
        </Button>
      {:else}
        {#if artifact.kind === 'html' && detail && !detail.binary}
          {#if !source}
            <IconButton quiet action="refresh" label="Reload this HTML canvas" onclick={() => (frameReloadNonce += 1)} />
          {/if}
          <IconButton quiet icon={source ? 'eye' : 'code'} label={source ? 'Show the canvas' : 'Show the HTML source'} pressed={source} active={source} onclick={() => (source = !source)} />
        {/if}
        {#if canEdit(detail) && detail?.artifact.id === artifact.id}
          <IconButton quiet action="edit" label="Edit the text" onclick={startEditing} />
        {/if}
        <IconButton quiet icon="quote" label={selection ? 'Quote the selected text in the next message' : 'Quote this artifact in the next message (its text as it is when you send)'}
          onmousedown={(event: MouseEvent) => event.preventDefault()} onclick={() => quote()} />
        {#if isText}
          <IconButton quiet icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : 'Copy the text'} disabled={!detail?.content} onclick={copy} />
        {/if}
        <IconButton quiet action="download" href={store.artifactDownloadUrl(scopeId, artifact.id)} download={artifact.filename} label={`Download ${artifact.filename}`} />
        {#if compact && scopeViewAllowed('repoArtifacts', !!store.scope(scopeId)?.internal)}
          <IconButton quiet icon="maximize-2" label="Open in the Workspace artifacts tab" onclick={openInTab} />
        {/if}
        <IconButton quiet action="delete" label="Delete this artifact" disabled={removing} onclick={remove} busy={removing} />
      {/if}
    </div>
  </div>
  {#if artifact.summary && !editing}<p class="av-summary">{artifact.summary}</p>{/if}

  <div class="av-body" class:editing class:frame={!editing && !source && !!detail && !detail.missing && (artifact.kind === 'html' || artifact.kind === 'image')} bind:this={body}>
    {#if editing}
      {#if saveError}
        <div class="av-note" class:warn={conflict} class:err={!conflict} role="alert">
          <span class="grow">{saveError}</span>
          {#if conflict}
            <Button size="sm" onclick={() => void loadTheirs()}>Load theirs</Button>
            <Button size="sm" disabled={saving} onclick={() => void save(true)}>Overwrite with mine</Button>
          {/if}
        </div>
      {:else if external}
        <div class="av-note warn" role="status">
          <span class="grow">A newer version was saved while you were editing.</span>
          <Button size="sm" onclick={() => void loadTheirs()}>Load theirs</Button>
        </div>
      {/if}
      <CodeEditor bind:value={draft} label={`Edit ${artifact.title}`} autofocus onsave={() => void save()} oncancel={cancelEditing} />
    {:else if loading}
      <Loading what="the artifact" />
    {:else if failed}
      <div class="av-note err" role="alert">{failed}</div>
    {:else if detail}
      {#if detail.missing}
        <div class="av-note warn" role="alert">The file of this artifact is missing from the howlness data folder. Delete it, or ask the agent to publish it again.</div>
      {:else if artifact.kind === 'image' && previewSrc}
        <img class="av-img" src={previewSrc} alt={artifact.title} />
      {:else if artifact.kind === 'html' && !source && previewSrc}
        <iframe bind:this={frameEl} class="av-frame" title={artifact.title} src={previewSrc}
          sandbox="allow-scripts allow-popups allow-forms allow-modals" referrerpolicy="no-referrer"></iframe>
      {:else if detail.binary}
        <div class="av-note">
          <span class="grow">{artifact.filename} · {Math.max(1, Math.round(artifact.size / 1024))} KB. It cannot be shown here.</span>
          <Button size="sm" action="download" href={store.artifactDownloadUrl(scopeId, artifact.id)} download={artifact.filename}>Download</Button>
        </div>
      {:else}
        {#if detail.truncated}<div class="av-note warn">It is large: only the start is shown.</div>{/if}
        {#if detail.content.trim() === ''}
          <div class="av-note">It is empty.</div>
        {:else if artifact.kind === 'markdown'}
          <div class="av-md"><Markdown text={detail.content} imageSession={artifact.sessionId} /></div>
        {:else}
          <pre class="av-text">{detail.content}</pre>
        {/if}
      {/if}
    {/if}
  </div>
  <QuoteSelectionBar pos={selection && !editing ? quotePos : null} value={selection || null} onQuote={(picked, note) => quote(picked, note)} />
</section>

<style>
  .av { display: flex; flex-direction: column; min-height: 0; min-width: 0; flex: 1; }
  .av-head { display: flex; align-items: flex-start; gap: 8px; padding: 7px 9px; border-bottom: 1px solid var(--border); }
  .av-ico { display: inline-flex; flex: none; padding-top: 2px; color: var(--primary); }
  .av-title { min-width: 0; flex: 1; display: grid; gap: 1px; }
  .av-title h4 { margin: 0; font: 600 var(--type-control) var(--sans); color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .av-sub { display: inline-flex; align-items: center; gap: 4px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: var(--type-micro) var(--sans); color: var(--faint); }
  .av-badge { border: 1px solid var(--warn); color: var(--warn); padding: 0 4px; line-height: 14px; }
  .av-summary { margin: 0; padding: 5px 10px; border-bottom: 1px solid var(--border); font: var(--type-hint)/1.45 var(--sans); color: var(--muted); }
  .av-actions { display: inline-flex; gap: 4px; flex: none; align-items: center; }
  .av-actions :global(a) { display: inline-flex; align-items: center; justify-content: center; text-decoration: none; color: inherit; }
  .av-body { flex: 1; min-height: 0; overflow: auto; padding: 10px 12px 16px; }
  .av-body.editing { display: flex; flex-direction: column; overflow: hidden; padding: 8px; }
  .av-body.frame { padding: 0; display: flex; }
  .av-frame { flex: 1; width: 100%; min-height: 320px; border: 0; background: var(--white); }
  .av-img { display: block; max-width: 100%; height: auto; margin: 12px auto; object-fit: contain; }
  .av-dirty { color: var(--warn); }
  .av-edit-state { font: var(--type-micro) var(--sans); color: var(--faint); white-space: nowrap; }
  .av-edit-state.warn { color: var(--warn); }
  .av-md { min-width: 0; }
  .av-text { margin: 0; font: var(--type-code)/1.55 var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
  .av-note { display: flex; align-items: center; gap: 7px; margin: 0 0 8px; padding: 6px 8px; border: 1px solid var(--border); font: var(--type-hint)/1.45 var(--sans); color: var(--muted); }
  .av-body.frame .av-note { margin: 8px; }
  .av-note .grow { flex: 1; }
  .av-note :global(a) { display: inline-flex; gap: 4px; align-items: center; text-decoration: none; color: inherit; }
  .av-note.warn { border-color: var(--warn); color: var(--warn); }
  .av-note.err { border-color: var(--error); color: var(--error); }
</style>
