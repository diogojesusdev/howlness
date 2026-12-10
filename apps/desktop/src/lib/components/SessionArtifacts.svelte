<script lang="ts">
import type { ArtifactContent, SessionArtifact } from '@howlness/protocol';
import { api } from '../api';
import { isUnseen, markSeen, readSeen, unseenCount, writeSeen, type Seen } from '../artifactsSeen';
import { canEdit, isConflict, sameText } from '../editing';
import { fmtTime } from '../format';
import { readSize, writeSize } from '../layout';
import { openInternal } from '../openInternal';
import { store } from '../store.svelte';
import CodeEditor from './CodeEditor.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import Spinner from './Spinner.svelte';

/**
 * The Artifacts tab of a session, on the right of the chat: what the agent chose to keep in front of the user
 * (`publish_artifact`). Closed it is a thin edge tab with a count and a dot for what is new; open it is a list with the
 * newest first and, below it, the reader, so one click shows the text and nothing navigates away from the chat.
 */
const sessionId = $derived(store.sessionId);
const list = $derived(store.artifacts);

let open = $state(readSize('artifactsOpen', 0, 0, 1) === 1);
let width = $state(readSize('artifactsWidth', 440, 300, 1000));
let selectedId = $state<string | null>(null);
let detail = $state<ArtifactContent | null>(null);
let loading = $state(false);
let failed = $state<string | null>(null);
let seen = $state<Seen>({});
let removing = $state(false);
let copied = $state(false);
/** Bumped by the refresh button, so a referenced file is read again even though nothing else changed. */
let reload = $state(0);

// Edit mode: the text being edited, the version of the file it started from (quoted on save, so a file the agent
// wrote meanwhile is never silently overwritten), and what a refused save said.
let editing = $state(false);
let draft = $state('');
let baseline = $state('');
let baseEtag = $state('');
let saving = $state(false);
let saveError = $state<string | null>(null);
let conflict = $state(false);
const dirty = $derived(editing && draft !== baseline);
/** The file changed on disk (a newer read came in) while the editor was open. */
const external = $derived(editing && !!detail && !!detail.etag && detail.etag !== baseEtag && !sameText(detail.content, baseline));

const selected = $derived(list.find((item) => item.id === selectedId) ?? null);
const unseen = $derived(unseenCount(list, seen));
const activeState = $derived(store.activeSession?.state ?? 'idle');

function setOpen(next: boolean): void {
  open = next;
  writeSize('artifactsOpen', next ? 1 : 0);
}

// A different session has its own artifacts, reader and "seen" marks.
let sessionFor: string | null = null;
let seenCount = 0;
$effect(() => {
  const id = sessionId;
  if (id === sessionFor) return;
  sessionFor = id;
  stopEditing();
  selectedId = null;
  detail = null;
  failed = null;
  seen = id ? readSeen(id) : {};
  seenCount = -1;
});

// The first artifact of a session opens the tab once while the user is watching, so it is not missed; later ones only
// light the dot. A session that already had artifacts when it was opened stays as the user left it.
$effect(() => {
  const count = list.length;
  if (seenCount === -1) {
    seenCount = count;
    return;
  }
  if (seenCount === 0 && count > 0 && !open) setOpen(true);
  seenCount = count;
});

// Open with nothing picked, or with the picked one dismissed: read the newest.
$effect(() => {
  if (!open) return;
  if (list.length === 0) {
    selectedId = null;
    return;
  }
  if (!selectedId || !list.some((item) => item.id === selectedId)) selectedId = list[0]!.id;
});

// Read the picked artifact whenever it, its revision, or (for a file in the folder) the turn it is written in changes.
let readToken = 0;
$effect(() => {
  const id = sessionId;
  const artifact = selected;
  void reload;
  void activeState;
  if (!open || !id || !artifact) {
    detail = null;
    return;
  }
  void artifact.updatedAt;
  const token = (readToken += 1);
  loading = detail?.artifact.id !== artifact.id;
  failed = null;
  void api.get<ArtifactContent>(`/api/sessions/${id}/artifacts/${artifact.id}`).then(
    (data) => {
      if (token !== readToken) return;
      detail = data;
      loading = false;
      seen = markSeen(seen, data.artifact, list);
      writeSeen(id, seen);
    },
    (error) => {
      if (token !== readToken) return;
      loading = false;
      detail = null;
      failed = error instanceof Error ? error.message : String(error);
    },
  );
});

function pick(artifact: SessionArtifact): void {
  if (artifact.id === selectedId) return;
  if (dirty && !window.confirm('Discard your unsaved edits?')) return;
  stopEditing();
  selectedId = artifact.id;
}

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

function cancelEditing(): void {
  if (dirty && !window.confirm('Discard your unsaved edits?')) return;
  stopEditing();
}

/** Throw the edits away and edit what is on disk now. */
async function loadTheirs(): Promise<void> {
  const id = sessionId;
  const artifact = selected;
  if (!id || !artifact) return;
  try {
    const data = await api.get<ArtifactContent>(`/api/sessions/${id}/artifacts/${artifact.id}`);
    if (sessionId !== id || selectedId !== artifact.id) return;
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
  const id = sessionId;
  const artifact = selected;
  if (!editing || !id || !artifact || saving || (!force && !dirty)) return;
  const text = draft;
  saving = true;
  saveError = null;
  try {
    const data = await api.put<ArtifactContent>(`/api/sessions/${id}/artifacts/${artifact.id}`, { content: text, etag: baseEtag, force });
    if (sessionId !== id || selectedId !== artifact.id) return;
    detail = data;
    baseline = text;
    baseEtag = data.etag ?? '';
    conflict = false;
    store.toast('info', `Saved “${artifact.title}”`);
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

async function dismiss(): Promise<void> {
  const artifact = selected;
  const id = sessionId;
  if (!artifact || !id) return;
  if (dirty && !window.confirm('Discard your unsaved edits?')) return;
  const warning = artifact.source === 'stored'
    ? `Remove “${artifact.title}”? Its text is deleted and cannot be brought back.`
    : `Remove “${artifact.title}” from the list? The file ${artifact.path} stays where it is.`;
  if (!window.confirm(warning)) return;
  removing = true;
  try {
    const data = await api.del<{ artifacts: SessionArtifact[] }>(`/api/sessions/${id}/artifacts/${artifact.id}`);
    if (sessionId === id) store.artifacts = data.artifacts;
    stopEditing();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    removing = false;
  }
}

function openFile(artifact: SessionArtifact): void {
  openInternal({ kind: 'file', path: artifact.path, from: null, to: null });
}

const kindIcon = (artifact: SessionArtifact) => (artifact.kind === 'markdown' ? 'file-text' : 'file-code') as 'file-text' | 'file-code';
</script>

{#if open}
  <ResizeHandle class="sa-divider" value={width} min={300} max={1000} invert label="Resize the Artifacts tab"
    onchange={(value) => { width = value; writeSize('artifactsWidth', value); }} />
  <aside class="sa-panel" style={`width:${width}px`} aria-label="Artifacts of this session">
    <header class="sa-head">
      <Icon name="files" size={14} />
      <h3>Artifacts</h3>
      <span class="sa-count" title={`${list.length} published in this session`}>{list.length}</span>
      <span class="grow"></span>
      <button type="button" class="ws-btn-tiny ws-btn-icon" title="Hide the Artifacts tab" aria-label="Hide the Artifacts tab" onclick={() => setOpen(false)}>
        <Icon name="chevron-right" size={13} />
      </button>
    </header>

    {#if list.length === 0}
      <div class="sa-empty">
        <Icon name="files" size={22} />
        <p><strong>Nothing published yet.</strong></p>
        <p>When the agent writes something worth keeping, such as a report, a plan or a spec, it shows up here to open and read.</p>
      </div>
    {:else}
      <ul class="sa-list" aria-label="Published artifacts">
        {#each list as artifact (artifact.id)}
          <li>
            <button type="button" class="sa-row" class:active={artifact.id === selectedId} aria-current={artifact.id === selectedId} onclick={() => pick(artifact)}>
              <span class="sa-ico" aria-hidden="true"><Icon name={kindIcon(artifact)} size={14} /></span>
              <span class="sa-row-main">
                <span class="sa-row-title">{artifact.title}</span>
                {#if artifact.summary}<span class="sa-row-sum">{artifact.summary}</span>{/if}
              </span>
              <span class="sa-row-meta">
                {#if isUnseen(artifact, seen)}<span class="sa-dot" title={artifact.revision > 1 ? 'Updated since you last read it' : 'New'}></span>{/if}
                {#if artifact.revision > 1}<span class="sa-rev" title={`Revision ${artifact.revision}`}>v{artifact.revision}</span>{/if}
                <span class="sa-time" title={new Date(artifact.updatedAt).toLocaleString()}>{fmtTime(artifact.updatedAt)}</span>
              </span>
            </button>
          </li>
        {/each}
      </ul>

      <section class="sa-reader" aria-label={selected ? `Reading ${selected.title}` : 'Reader'}>
        {#if selected}
          <div class="sa-reader-head">
            <div class="sa-reader-title">
              <h4 title={selected.title}>{selected.title}{#if dirty}<span class="sa-dirty" title="Unsaved edits"> ●</span>{/if}</h4>
              <span class="sa-reader-sub" title={selected.source === 'file' ? selected.path : undefined}>
                {#if selected.source === 'file'}<Icon name="file" size={11} />{selected.path}{:else}Kept by howlness{/if}
                · {selected.revision > 1 ? `revision ${selected.revision}, ` : ''}updated {fmtTime(selected.updatedAt)}
              </span>
            </div>
            <div class="sa-actions">
              {#if editing}
                <span class="sa-edit-state" class:warn={dirty}>{dirty ? 'unsaved' : 'editing'} · Ctrl+S</span>
                <button type="button" class="ws-btn-small" class:is-busy={saving} disabled={saving || !dirty} title="Save (Ctrl+S)" onclick={() => void save()}>
                  {#if saving}<Spinner size={11} />{:else}<Icon name="save" size={12} />{/if}Save
                </button>
                <button type="button" class="ws-btn-small" disabled={saving} title={dirty ? 'Throw the edits away (Escape)' : 'Back to reading (Escape)'} onclick={cancelEditing}>
                  {dirty ? 'Cancel' : 'Done'}
                </button>
              {:else}
              {#if canEdit(detail) && detail?.artifact.id === selected.id}
                <button type="button" class="ws-btn-tiny ws-btn-icon" title="Edit the text" aria-label="Edit the text" onclick={startEditing}>
                  <Icon name="pencil" size={13} />
                </button>
              {/if}
              <button type="button" class="ws-btn-tiny ws-btn-icon" title={copied ? 'Copied' : 'Copy the text'} aria-label="Copy the text" disabled={!detail?.content} onclick={copy}>
                <Icon name={copied ? 'check' : 'copy'} size={13} />
              </button>
              {#if selected.source === 'file'}
                <button type="button" class="ws-btn-tiny ws-btn-icon" title="Read it again from the file" aria-label="Read it again from the file" onclick={() => (reload += 1)}>
                  <Icon name="rotate-cw" size={13} />
                </button>
                <button type="button" class="ws-btn-tiny ws-btn-icon" title="Open it in the folder's Artifacts tab (the file editor)" aria-label="Open it in the file editor" onclick={() => openFile(selected)}>
                  <Icon name="external-link" size={13} />
                </button>
              {/if}
              <button type="button" class="ws-btn-tiny ws-btn-icon" title={selected.source === 'stored' ? 'Delete this artifact' : 'Remove it from the list (the file stays)'} aria-label="Remove this artifact" disabled={removing} onclick={dismiss}>
                {#if removing}<Spinner size={11} />{:else}<Icon name="trash" size={13} />{/if}
              </button>
              {/if}
            </div>
          </div>

          <div class="sa-body" class:editing>
            {#if editing}
              {#if saveError}
                <div class="sa-note" class:warn={conflict} class:err={!conflict} role="alert">
                  <span class="grow">{saveError}</span>
                  {#if conflict}
                    <button type="button" class="ws-btn-tiny" onclick={() => void loadTheirs()}>Load theirs</button>
                    <button type="button" class="ws-btn-tiny" disabled={saving} onclick={() => void save(true)}>Overwrite with mine</button>
                  {/if}
                </div>
              {:else if external}
                <div class="sa-note warn" role="status">
                  <span class="grow">The file changed on disk while you were editing.</span>
                  <button type="button" class="ws-btn-tiny" onclick={() => void loadTheirs()}>Load theirs</button>
                </div>
              {/if}
              <CodeEditor bind:value={draft} label={`Edit ${selected.title}`} autofocus onsave={() => void save()} oncancel={cancelEditing} />
            {:else if loading}
              <div class="sa-note"><Spinner size={12} /> Opening…</div>
            {:else if failed}
              <div class="sa-note err" role="alert">{failed}</div>
            {:else if detail}
              {#if detail.missing}
                <div class="sa-note warn">The file <code>{detail.artifact.path}</code> is no longer in the working folder. Remove the artifact, or ask the agent to publish it again.</div>
              {:else if detail.binary}
                <div class="sa-note">This file is not text, so there is nothing to show here.</div>
              {:else}
                {#if detail.truncated}<div class="sa-note warn">The file is large: only the start is shown.</div>{/if}
                {#if detail.content.trim() === ''}
                  <div class="sa-note">It is empty.</div>
                {:else if detail.artifact.kind === 'markdown'}
                  <div class="sa-md"><Markdown text={detail.content} /></div>
                {:else}
                  <pre class="sa-text">{detail.content}</pre>
                {/if}
              {/if}
            {/if}
          </div>
        {/if}
      </section>
    {/if}
  </aside>
{:else}
  <button type="button" class="sa-edge" class:fresh={unseen > 0} aria-expanded="false"
    title={list.length ? `${list.length} artifact${list.length === 1 ? '' : 's'} published in this session${unseen ? `, ${unseen} new` : ''}` : 'Artifacts: what the agent publishes shows up here'}
    onclick={() => setOpen(true)}>
    <span class="sa-edge-ico" aria-hidden="true"><Icon name="files" size={14} /></span>
    <span class="sa-edge-label">Artifacts</span>
    {#if list.length > 0}<span class="sa-edge-count">{list.length}</span>{/if}
    {#if unseen > 0}<span class="sa-dot" aria-label={`${unseen} new`}></span>{/if}
  </button>
{/if}

<style>
  .sa-panel {
    display: flex; flex-direction: column; min-width: 0; min-height: 0; flex: none; max-width: 70%;
    border: 1px solid var(--border); background: var(--bg);
  }
  .sa-head { display: flex; align-items: center; gap: 7px; padding: 6px 8px; border-bottom: 1px solid var(--border); color: var(--muted); }
  .sa-head h3 { margin: 0; font: 600 12.5px var(--sans); color: var(--text); }
  .sa-head .grow { flex: 1; }
  .sa-count { font: 11px var(--mono); color: var(--muted); border: 1px solid var(--border-strong); padding: 0 6px; line-height: 16px; }

  .sa-empty { display: grid; gap: 4px; justify-items: center; align-content: center; flex: 1; padding: 24px 22px; text-align: center; color: var(--muted); font: 12.5px/1.5 var(--sans); }
  .sa-empty p { margin: 0; }
  .sa-empty strong { color: var(--text); }

  .sa-list { list-style: none; margin: 0; padding: 0; max-height: 34%; min-height: 44px; overflow-y: auto; flex: none; border-bottom: 1px solid var(--border); }
  .sa-row {
    display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 9px; text-align: left; cursor: pointer;
    background: none; border: 0; border-left: 2px solid transparent; color: var(--muted); font: 12px var(--sans);
  }
  .sa-row:hover { background: rgba(240, 228, 212, 0.04); color: var(--text); }
  .sa-row.active { background: rgba(217, 164, 65, 0.1); border-left-color: var(--primary); color: var(--text); }
  .sa-ico { display: inline-flex; flex: none; color: var(--primary); }
  .sa-row-main { display: grid; min-width: 0; flex: 1; gap: 1px; }
  .sa-row-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--text); }
  .sa-row-sum { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; color: var(--faint); }
  .sa-row-meta { display: inline-flex; align-items: center; gap: 6px; flex: none; font: 10.5px var(--mono); color: var(--faint); }
  .sa-rev { border: 1px solid var(--border-strong); padding: 0 4px; line-height: 14px; color: var(--muted); }
  .sa-dot { display: inline-block; width: 7px; height: 7px; background: var(--primary); flex: none; }

  .sa-reader { display: flex; flex-direction: column; min-height: 0; flex: 1; }
  .sa-reader-head { display: flex; align-items: flex-start; gap: 8px; padding: 7px 9px; border-bottom: 1px solid var(--border); }
  .sa-reader-title { min-width: 0; flex: 1; display: grid; gap: 1px; }
  .sa-reader-title h4 { margin: 0; font: 600 13px var(--sans); color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sa-reader-sub { display: inline-flex; align-items: center; gap: 4px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 10.5px var(--mono); color: var(--faint); }
  .sa-actions { display: inline-flex; gap: 4px; flex: none; }
  .sa-body { flex: 1; min-height: 0; overflow: auto; padding: 10px 12px 16px; }
  .sa-body.editing { display: flex; flex-direction: column; overflow: hidden; padding: 8px; }
  .sa-dirty { color: var(--warn); }
  .sa-edit-state { align-self: center; font: 10.5px var(--mono); color: var(--faint); white-space: nowrap; }
  .sa-edit-state.warn { color: var(--warn); }
  .sa-note .grow { flex: 1; }
  .sa-md { min-width: 0; }
  .sa-text { margin: 0; font: 12px/1.55 var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
  .sa-note { display: flex; align-items: center; gap: 7px; margin-bottom: 8px; padding: 6px 8px; border: 1px solid var(--border); font: 12px/1.45 var(--sans); color: var(--muted); }
  .sa-note.warn { border-color: var(--warn); color: var(--warn); }
  .sa-note.err { border-color: var(--error); color: var(--error); }

  /* Closed: a thin tab on the right edge, like the repos strip on the left. */
  .sa-edge {
    position: relative; flex: none; display: flex; flex-direction: column; align-items: center; gap: 8px; width: 30px; padding: 8px 0;
    background: transparent; border: 0; border-left: 1px solid var(--border); color: var(--muted); font: inherit; cursor: pointer;
  }
  .sa-edge:hover { color: var(--text); background: rgba(240, 228, 212, 0.04); }
  .sa-edge.fresh { color: var(--text); }
  .sa-edge-ico { display: inline-flex; color: var(--primary); }
  .sa-edge-label { writing-mode: vertical-rl; font: 600 12px var(--sans); letter-spacing: .02em; white-space: nowrap; }
  .sa-edge-count { font: 10.5px var(--mono); color: var(--muted); border: 1px solid var(--border-strong); padding: 0 4px; line-height: 14px; }
  .sa-edge .sa-dot { position: absolute; top: 6px; right: 5px; }

  /* The handle sits in a flex row here, not in a grid track like the other dividers. */
  :global(.sa-divider) { flex: none; width: 1px; }
</style>
