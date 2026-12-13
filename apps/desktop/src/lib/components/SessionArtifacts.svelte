<script lang="ts">
import type { RepoArtifact } from '@howlness/protocol';
import { markSeen, readSeen, unseenCount, writeSeen, type Seen } from '../artifactsSeen';
import { store } from '../store.svelte';
import ArtifactList from './ArtifactList.svelte';
import ArtifactViewer from './ArtifactViewer.svelte';
import Icon from './Icon.svelte';
import DockPanel from '../ui/DockPanel.svelte';
import IconButton from '../ui/IconButton.svelte';

/**
 * The Session artifacts panel, in the side dock on the right of the chat: the workspace's artifacts filtered to what
 * this session published (the workspace's Artifacts tab has everyone's). Closed it is a thin edge tab with a count and a dot for what is new; open it is the list, newest
 * first, with the reader below, so one click shows a design or a report without leaving the chat.
 */
const sessionId = $derived(store.sessionId);
const scopeId = $derived(store.activeSession?.scopeId ?? store.scopeId ?? '');
const list = $derived(store.artifactsScope === scopeId ? store.sessionArtifacts : []);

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
    <div class="sa-list"><ArtifactList {list} {selectedId} {seen} onPick={(artifact) => (selectedId = artifact.id)} /></div>
    {#if selected}<ArtifactViewer {scopeId} artifact={selected} compact onRead={seenNow} />{/if}
  {/if}
</DockPanel>

<style>
  .sa-count { font: 11px var(--mono); color: var(--muted); border: 1px solid var(--border-strong); padding: 0 6px; line-height: 16px; }

  .sa-empty { display: grid; gap: 4px; justify-items: center; align-content: center; flex: 1; padding: 24px 22px; text-align: center; color: var(--muted); font: 12.5px/1.5 var(--sans); }
  .sa-empty p { margin: 0; }
  .sa-empty strong { color: var(--text); }

  .sa-list { max-height: 34%; min-height: 44px; overflow-y: auto; flex: none; border-bottom: 1px solid var(--border); }
  .sa-dot { display: inline-block; width: 7px; height: 7px; background: var(--primary); flex: none; }
  .sa-edge-count { font: 10.5px var(--mono); color: var(--muted); border: 1px solid var(--border-strong); padding: 0 4px; line-height: 14px; }
</style>
