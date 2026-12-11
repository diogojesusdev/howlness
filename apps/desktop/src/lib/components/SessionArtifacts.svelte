<script lang="ts">
import type { RepoArtifact } from '@howlness/protocol';
import { markSeen, readSeen, unseenCount, writeSeen, type Seen } from '../artifactsSeen';
import { readSize, writeSize } from '../layout';
import { store } from '../store.svelte';
import ArtifactList from './ArtifactList.svelte';
import ArtifactViewer from './ArtifactViewer.svelte';
import Icon from './Icon.svelte';
import ResizeHandle from './ResizeHandle.svelte';

/**
 * The session's Artifacts panel, on the right of the chat: the repo's Artifacts collection filtered to what this
 * session published. Closed it is a thin edge tab with a count and a dot for what is new; open it is the list, newest
 * first, with the reader below, so one click shows a design or a report without leaving the chat.
 */
const sessionId = $derived(store.sessionId);
const scopeId = $derived(store.activeSession?.scopeId ?? store.scopeId ?? '');
const list = $derived(store.artifactsScope === scopeId ? store.sessionArtifacts : []);

let open = $state(readSize('artifactsOpen', 0, 0, 1) === 1);
let width = $state(readSize('artifactsWidth', 440, 300, 1000));
let selectedId = $state<string | null>(null);
let seen = $state<Seen>({});

const selected = $derived(list.find((item) => item.id === selectedId) ?? null);
const unseen = $derived(unseenCount(list, seen));

function setOpen(next: boolean): void {
  open = next;
  writeSize('artifactsOpen', next ? 1 : 0);
}

$effect(() => {
  const id = scopeId;
  if (!id) return;
  seen = readSeen(id);
  void store.loadArtifacts(id);
});

// A different session has its own list and reader.
let sessionFor: string | null = null;
let seenCount = 0;
$effect(() => {
  const id = sessionId;
  if (id === sessionFor) return;
  sessionFor = id;
  selectedId = null;
  seenCount = -1;
});

// The first artifact of a session opens the panel once while the user is watching, so it is not missed; later ones
// only light the dot. A session that already had artifacts when it was opened stays as the user left it.
$effect(() => {
  const count = list.length;
  if (seenCount === -1) {
    seenCount = count;
    return;
  }
  if (seenCount === 0 && count > 0 && !open) setOpen(true);
  seenCount = count;
});

// A link in this session's chat asked for one of its artifacts.
$effect(() => {
  const wanted = store.pendingArtifact;
  if (!wanted?.panel || !list.some((item) => item.id === wanted.id)) return;
  store.pendingArtifact = null;
  selectedId = wanted.id;
  if (!open) setOpen(true);
});

// Open with nothing picked, or with the picked one deleted: show the newest.
$effect(() => {
  if (!open) return;
  if (!selectedId || !list.some((item) => item.id === selectedId)) selectedId = list[0]?.id ?? null;
});

function seenNow(artifact: RepoArtifact): void {
  seen = markSeen(seen, artifact, store.repoArtifacts);
  writeSeen(scopeId, seen);
}
</script>

{#if open}
  <ResizeHandle class="sa-divider" value={width} min={300} max={1000} invert label="Resize the Artifacts panel"
    onchange={(value) => { width = value; writeSize('artifactsWidth', value); }} />
  <aside class="sa-panel" style={`width:${width}px`} aria-label="Artifacts of this session">
    <header class="sa-head">
      <Icon name="artifact" size={14} />
      <h3>Artifacts</h3>
      <span class="sa-count" title={`${list.length} published in this session`}>{list.length}</span>
      <span class="grow"></span>
      <button type="button" class="ws-btn-tiny ws-btn-icon" title="All of this repo's artifacts" aria-label="Open the repo's Artifacts tab" onclick={() => (store.scopeView = 'repoArtifacts')}>
        <Icon name="maximize-2" size={13} />
      </button>
      <button type="button" class="ws-btn-tiny ws-btn-icon" title="Hide the Artifacts panel" aria-label="Hide the Artifacts panel" onclick={() => setOpen(false)}>
        <Icon name="chevron-right" size={13} />
      </button>
    </header>

    {#if list.length === 0}
      <div class="sa-empty">
        <Icon name="artifact" size={22} />
        <p><strong>Nothing published yet.</strong></p>
        <p>Designs, mockups, prototypes and reports this session makes for you show up here. The repo's Artifacts tab has every session's.</p>
      </div>
    {:else}
      <div class="sa-list"><ArtifactList {list} {selectedId} {seen} onPick={(artifact) => (selectedId = artifact.id)} /></div>
      {#if selected}<ArtifactViewer {scopeId} artifact={selected} compact onRead={seenNow} />{/if}
    {/if}
  </aside>
{:else}
  <button type="button" class="sa-edge" class:fresh={unseen > 0} aria-expanded="false"
    title={list.length ? `${list.length} artifact${list.length === 1 ? '' : 's'} published in this session${unseen ? `, ${unseen} new` : ''}` : 'Artifacts: designs and reports this session makes show up here'}
    onclick={() => setOpen(true)}>
    <span class="sa-edge-ico" aria-hidden="true"><Icon name="artifact" size={14} /></span>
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

  .sa-list { max-height: 34%; min-height: 44px; overflow-y: auto; flex: none; border-bottom: 1px solid var(--border); }
  .sa-dot { display: inline-block; width: 7px; height: 7px; background: var(--primary); flex: none; }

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
