<script lang="ts">
import type { RepoArtifact } from '@howlness/protocol';
import { isUnseen, markSeen, readSeen, unseenCount, writeSeen, type Seen } from '../artifactsSeen';
import { store } from '../store.svelte';
import { fmtTime } from '../format';
import type { IconName } from '../icons';
import ArtifactViewer from './ArtifactViewer.svelte';
import Icon from './Icon.svelte';
import DockPanel from '../ui/DockPanel.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';

/**
 * The Session artifacts panel, in the side dock on the right of the chat: the workspace's artifacts filtered to what
 * this session published (the workspace's Artifacts tab has everyone's). Closed it is a thin edge tab with a count and a dot for what is new.
 * Open, it is one of two views, so it is always clear what exists and what is open: the index (every artifact as a card,
 * newest first, the one you last read marked) or the reader (one artifact, with a "All artifacts" bar to go back).
 * A session with a single artifact opens straight into the reader.
 */
const KIND: Record<RepoArtifact['kind'], { icon: IconName; label: string }> = {
  markdown: { icon: 'file-text', label: 'Markdown' },
  text: { icon: 'file-code', label: 'Text' },
  html: { icon: 'globe', label: 'HTML canvas' },
  image: { icon: 'image', label: 'Image' },
  file: { icon: 'file', label: 'File' },
};
/** The artifact read last, so the index can say where you were after going back. */
let lastReadId = $state<string | null>(null);
/** An artifact from another session in the workspace explicitly opened in this panel. */
let pinnedId = $state<string | null>(null);
const sessionId = $derived(store.sessionId);
const scopeId = $derived(store.activeSession?.scopeId ?? store.scopeId ?? '');
const list = $derived.by(() => {
  if (store.artifactsScope !== scopeId) return [];
  const own = store.sessionArtifacts;
  if (!pinnedId || own.some((item) => item.id === pinnedId)) return own;
  const extra = store.repoArtifacts.find((item) => item.id === pinnedId);
  return extra ? [extra, ...own] : own;
});

// The panel always starts collapsed: whether it is open is not a preference, it is what this moment asks for (the
// edge tab, or a link in the chat), and remembering it meant every later start began with a panel the user had closed.
let open = $state(false);
let selectedId = $state<string | null>(null);
let seen = $state<Seen>({});

const selected = $derived(list.find((item) => item.id === selectedId) ?? null);
const unseen = $derived(unseenCount(list, seen));

/** Opens or closes the panel for now. It writes no preference; the width is the only part of this panel remembered. */
function setOpen(next: boolean): void {
  open = next;
}

$effect(() => {
  const id = scopeId;
  if (!id) return;
  seen = readSeen(id);
  void store.loadArtifacts(id);
});

// A different session has its own list and reader.
let sessionFor: string | null = null;
$effect(() => {
  const id = sessionId;
  if (id === sessionFor) return;
  sessionFor = id;
  selectedId = null;
});

// A link or publish_artifact call asked to open an artifact in the right-side panel.
$effect(() => {
  const wanted = store.pendingArtifact;
  if (!wanted?.panel) return;
  const exists = list.some((item) => item.id === wanted.id) || store.repoArtifacts.some((item) => item.id === wanted.id);
  if (!exists) return;
  store.pendingArtifact = null;
  pinnedId = wanted.id;
  selectedId = wanted.id;
  lastReadId = wanted.id;
  if (!open) setOpen(true);
});

// The picked one was deleted: back to the index. A session with one artifact has nothing to choose from.
$effect(() => {
  if (!open) return;
  if (selectedId && !list.some((item) => item.id === selectedId)) selectedId = null;
  if (!selectedId && list.length === 1) selectedId = list[0]!.id;
});

function pick(artifact: RepoArtifact): void {
  selectedId = artifact.id;
  lastReadId = artifact.id;
}

function seenNow(artifact: RepoArtifact): void {
  seen = markSeen(seen, artifact, store.repoArtifacts);
  writeSeen(scopeId, seen);
}
</script>

<DockPanel id="session-artifacts" title="Session artifacts" label="session artifacts panel" icon="artifact" {open} onToggle={setOpen}
  ariaLabel="Artifacts of this session">
  {#snippet extra()}
    <span class="sa-count" title={`${list.length} published in this session`}>{list.length}</span>
  {/snippet}
  {#snippet actions()}
    <IconButton icon="maximize-2" label="Open the workspace's Artifacts tab (all of its artifacts)" onclick={() => (store.scopeView = 'repoArtifacts')} />
  {/snippet}
  <!-- Closed, the count and the dot are the whole announcement of a new artifact: the panel itself waits for a click. -->
  {#snippet edge()}
    {#if list.length > 0}<span class="sa-edge-count" title={`${list.length} published in this session${unseen ? `, ${unseen} new` : ''}`}>{list.length}</span>{/if}
    {#if unseen > 0}<span class="sa-dot" aria-label={`${unseen} new`}></span>{/if}
  {/snippet}

  {#if list.length === 0}
    <div class="sa-empty">
      <Icon name="artifact" size={22} />
      <p><strong>Nothing published yet.</strong></p>
      <p>Designs, mockups, prototypes and reports this session makes for you show up here. The workspace's Artifacts tab has every session's.</p>
    </div>
  {:else}
    {#if selected}
      <div class="sa-bar">
        {#if list.length > 1}
          <Button size="sm" variant="ghost" icon="arrow-left" title="Back to the list of this session's artifacts" onclick={() => (selectedId = null)}>All artifacts</Button>
          <span class="sa-pos" title="Which one of this session's artifacts is open">{list.findIndex((item) => item.id === selected.id) + 1} of {list.length}</span>
        {:else}
          <span class="sa-pos">The only artifact of this session</span>
        {/if}
      </div>
      <ArtifactViewer {scopeId} artifact={selected} compact onRead={seenNow} />
    {:else}
      <ul class="sa-index" aria-label="Artifacts of this session">
        {#each list as artifact (artifact.id)}
          {@const kind = KIND[artifact.kind]}
          <li>
            <button type="button" class="sa-card" class:was-open={artifact.id === lastReadId} onclick={() => pick(artifact)}>
              <span class="sa-card-ico" aria-hidden="true"><Icon name={kind.icon} size={16} /></span>
              <span class="sa-card-main">
                <span class="sa-card-title">{artifact.title}</span>
                {#if artifact.summary}<span class="sa-card-sum">{artifact.summary}</span>{/if}
                <span class="sa-card-meta">
                  <span>{kind.label}</span>
                  <span title={new Date(artifact.updatedAt).toLocaleString()}>{fmtTime(artifact.updatedAt)}</span>
                  {#if artifact.lastEditor.by === 'user'}<span title="You edited it last">edited by you</span>{/if}
                </span>
              </span>
              {#if isUnseen(artifact, seen)}<span class="sa-new" title="New or changed by an agent since you last opened it">new</span>
              {:else if artifact.id === lastReadId}<span class="sa-last" title="The one you read last">last read</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</DockPanel>

<style>
  .sa-count { font: 11px var(--mono); color: var(--muted); border: 1px solid var(--border-strong); padding: 0 6px; line-height: 16px; }

  .sa-empty { display: grid; gap: 4px; justify-items: center; align-content: center; flex: 1; padding: 24px 22px; text-align: center; color: var(--muted); font: 12.5px/1.5 var(--sans); }
  .sa-empty p { margin: 0; }
  .sa-empty strong { color: var(--text); }

  .sa-bar { display: flex; align-items: center; gap: 8px; flex: none; padding: 3px 8px; border-bottom: 1px solid var(--border); background: var(--surface); }
  .sa-pos { font: 10.5px var(--mono); color: var(--faint); }
  .sa-index { list-style: none; margin: 0; padding: 8px; display: grid; gap: 6px; align-content: start; flex: 1; min-height: 0; overflow-y: auto; }
  .sa-card { display: flex; align-items: flex-start; gap: 10px; width: 100%; padding: 9px 10px; text-align: left; cursor: pointer; font: 12px var(--sans); color: var(--muted); background: var(--surface); border: 1px solid var(--border); border-left: 3px solid var(--border-strong); }
  .sa-card:hover { border-color: var(--primary); color: var(--text); }
  .sa-card.was-open { border-left-color: var(--primary); }
  .sa-card-ico { flex: none; display: inline-flex; margin-top: 1px; color: var(--primary); }
  .sa-card-main { display: grid; gap: 3px; min-width: 0; flex: 1; }
  .sa-card-title { color: var(--text); font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sa-card-sum { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; color: var(--muted); font-size: 11.5px; line-height: 1.4; }
  .sa-card-meta { display: flex; flex-wrap: wrap; gap: 4px 10px; font: 10.5px var(--mono); color: var(--faint); }
  .sa-new, .sa-last { flex: none; font: 9.5px var(--mono); text-transform: uppercase; letter-spacing: .05em; padding: 0 5px; line-height: 15px; }
  .sa-new { background: var(--primary); color: #201c19; font-weight: 700; }
  .sa-last { border: 1px solid var(--border-strong); color: var(--muted); }
  .sa-dot { display: inline-block; width: 7px; height: 7px; background: var(--primary); flex: none; }
  .sa-edge-count { font: 10.5px var(--mono); color: var(--muted); border: 1px solid var(--border-strong); padding: 0 4px; line-height: 14px; }
</style>
