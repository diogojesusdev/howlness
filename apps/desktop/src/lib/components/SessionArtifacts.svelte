<script lang="ts">
import type { RepoArtifact } from '@howlness/protocol';
import { isUnseen, type Seen } from '../artifactsSeen';
import { store } from '../store.svelte';
import { fmtTime } from '../format';
import type { IconName } from '../icons';
import { untrack } from 'svelte';
import { allSelected, deletePrompt, keepListed, toggleSelected } from '../artifactSelection';
import ArtifactViewer from './ArtifactViewer.svelte';
import Icon from './Icon.svelte';
import SelectionTick from './SelectionTick.svelte';
import Button from '../ui/Button.svelte';
import { confirmAction, confirms } from '../ui/confirm.svelte';

/**
 * The body of the side panel's Session artifacts tab: the workspace's artifacts filtered to what this session
 * published (the workspace's Artifacts tab has everyone's). Two views, so it is always clear what exists and what is
 * open: the index (every artifact as a card, newest first, the one you last read marked) or the reader (one artifact,
 * with an "All artifacts" bar to go back). A session with a single artifact opens straight into the reader.
 *
 * The panel around it — the tabs, the header, the collapse and the open state — is `components/RightPanel.svelte`,
 * which also owns the list and the seen marks: the tab has to say what is new before this body is ever looked at.
 */
let {
  scopeId,
  list,
  seen,
  reveal,
  visible,
  onSeen,
}: {
  /** The workspace the artifacts belong to. */
  scopeId: string;
  /** What this session published, with the artifact of another session the user opened here on top. */
  list: RepoArtifact[];
  /** Which artifacts, and which version of each, the user has looked at. */
  seen: Seen;
  /** An artifact to open in the reader; a new object each time, so the same one can be asked for again. */
  reveal: { id: string } | null;
  /** The panel is open on this tab: only then does the reader pick something by itself. */
  visible: boolean;
  onSeen: (artifact: RepoArtifact) => void;
} = $props();

const KIND: Record<RepoArtifact['kind'], { icon: IconName; label: string }> = {
  markdown: { icon: 'file-text', label: 'Markdown' },
  text: { icon: 'file-code', label: 'Text' },
  html: { icon: 'globe', label: 'HTML canvas' },
  image: { icon: 'image', label: 'Image' },
  file: { icon: 'file', label: 'File' },
};
/** The artifact read last, so the index can say where you were after going back. */
let lastReadId = $state<string | null>(null);
let selectedId = $state<string | null>(null);
const selected = $derived(list.find((item) => item.id === selectedId) ?? null);

// A different session has its own list and reader.
let sessionFor: string | null = untrack(() => store.sessionId);
$effect(() => {
  const id = store.sessionId;
  if (id === sessionFor) return;
  sessionFor = id;
  selectedId = null;
  stopSelecting();
});

// A publish that asked to be shown, or a link to an artifact: it opens in the reader.
let appliedReveal: { id: string } | null = null;
$effect(() => {
  const wanted = reveal;
  if (!wanted || wanted === appliedReveal) return;
  appliedReveal = wanted;
  if (!list.some((artifact) => artifact.id === wanted.id)) return;
  selectedId = wanted.id;
  lastReadId = wanted.id;
});

// The picked one was deleted: back to the index. A session with one artifact has nothing to choose from.
$effect(() => {
  if (!visible) return;
  if (selectedId && !list.some((artifact) => artifact.id === selectedId)) selectedId = null;
  if (!selectedId && list.length === 1) selectedId = list[0]!.id;
});

function pick(artifact: RepoArtifact): void {
  selectedId = artifact.id;
  lastReadId = artifact.id;
}

/** Select mode: the cards are ticked instead of opened, to delete several at once. */
let selecting = $state(false);
let ticked = $state<readonly string[]>([]);
let deleting = $state(false);

function stopSelecting(): void {
  selecting = false;
  ticked = [];
}

// A tick never outlives its artifact; the reader, a session switch or the last card leaving also end the mode.
$effect(() => {
  ticked = keepListed(ticked, list);
  if (selecting && (selected || list.length < 2)) stopSelecting();
});

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape' && selecting && !deleting && !confirms.current) stopSelecting();
}

/** Asks first, with the count; nothing is deleted without a yes. */
async function deleteThese(items: RepoArtifact[], kind: 'selected' | 'all'): Promise<void> {
  if (items.length === 0 || deleting) return;
  if (!(await confirmAction(deletePrompt(items, kind, store.sessionId)))) return;
  deleting = true;
  try {
    await store.deleteArtifacts(scopeId, items.map((item) => item.id));
    stopSelecting();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    deleting = false;
  }
}
</script>

<svelte:window onkeydown={onKey} />

{#if selected}
  <div class="sa-bar">
    {#if list.length > 1}
      <Button size="sm" quiet icon="arrow-left" title="Back to the list of this session's artifacts" onclick={() => (selectedId = null)}>All artifacts</Button>
      <span class="sa-pos" title="Which one of this session's artifacts is open">{list.findIndex((item) => item.id === selected.id) + 1} of {list.length}</span>
    {:else}
      <span class="sa-pos">The only artifact of this session</span>
    {/if}
  </div>
  <ArtifactViewer {scopeId} artifact={selected} compact onRead={onSeen} />
{:else}
  <div class="sa-tools" role="toolbar" aria-label="Delete artifacts">
    {#if selecting}
      <span class="sa-count" aria-live="polite">{ticked.length} selected</span>
      <Button size="sm" quiet title={allSelected(ticked, list) ? 'Untick every artifact' : 'Tick every artifact in the list'} disabled={deleting}
        onclick={() => (ticked = allSelected(ticked, list) ? [] : list.map((item) => item.id))}>{allSelected(ticked, list) ? 'Select none' : 'Select all'}</Button>
      <Button size="sm" quiet variant="danger" action="delete" title="Delete the ticked artifacts" disabled={ticked.length === 0} busy={deleting}
        onclick={() => void deleteThese(list.filter((item) => ticked.includes(item.id)), 'selected')}>Delete</Button>
      <Button size="sm" quiet title="Leave select mode (Esc)" disabled={deleting} onclick={stopSelecting}>Cancel</Button>
    {:else}
      <Button size="sm" quiet icon="square-check" title="Tick several artifacts to delete them together" onclick={() => (selecting = true)}>Select</Button>
      <span class="sa-spacer"></span>
      <Button size="sm" quiet variant="danger" action="delete" title="Delete every artifact in this list" busy={deleting}
        onclick={() => void deleteThese(list, 'all')}>Delete all</Button>
    {/if}
  </div>
  <ul class="sa-index" aria-label="Artifacts of this session">
    {#each list as artifact (artifact.id)}
      {@const kind = KIND[artifact.kind]}
      {@const picked = ticked.includes(artifact.id)}
      <li>
        <button type="button" class="sa-card" class:was-open={!selecting && artifact.id === lastReadId} class:picked
          role={selecting ? 'checkbox' : undefined} aria-checked={selecting ? picked : undefined}
          aria-label={selecting ? `${picked ? 'Deselect' : 'Select'} ${artifact.title}` : undefined}
          onclick={() => (selecting ? (ticked = toggleSelected(ticked, artifact.id)) : pick(artifact))}>
          {#if selecting}<span class="sa-tick"><SelectionTick checked={picked} /></span>{/if}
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

<style>
  .sa-bar { display: flex; align-items: center; gap: 8px; flex: none; padding: 3px 8px; border-bottom: 1px solid var(--border); background: var(--surface); }
  .sa-pos { font: var(--type-micro) var(--mono); color: var(--faint); }
  .sa-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; flex: none; padding: 4px 8px; border-bottom: 1px solid var(--border); background: var(--surface); }
  .sa-spacer { flex: 1; }
  .sa-count { flex: 1; min-width: 0; color: var(--accent); font: 600 var(--type-hint) var(--sans); white-space: nowrap; }
  .sa-tick { flex: none; display: inline-flex; margin-top: 3px; }
  .sa-card.picked { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 8%, var(--surface)); }
  .sa-index { list-style: none; margin: 0; padding: 8px; display: grid; gap: 6px; align-content: start; flex: 1; min-height: 0; overflow-y: auto; }
  .sa-card { display: flex; align-items: flex-start; gap: 10px; width: 100%; padding: 9px 10px; text-align: left; cursor: pointer; font: var(--type-hint) var(--sans); color: var(--muted); background: var(--surface); border: 1px solid var(--border); border-left: 3px solid var(--border-strong); }
  .sa-card:hover { border-color: var(--primary); color: var(--text); }
  .sa-card.was-open { border-left-color: var(--primary); }
  .sa-card-ico { flex: none; display: inline-flex; margin-top: 1px; color: var(--primary); }
  .sa-card-main { display: grid; gap: 3px; min-width: 0; flex: 1; }
  .sa-card-title { color: var(--text); font-weight: 600; font-size: var(--type-control); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sa-card-sum { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; color: var(--muted); font-size: var(--type-hint); line-height: 1.4; }
  .sa-card-meta { display: flex; flex-wrap: wrap; gap: 4px 10px; font: var(--type-micro) var(--sans); color: var(--faint); }
  .sa-new, .sa-last { flex: none; font: var(--type-micro) var(--sans); padding: 0 5px; line-height: 15px; }
  .sa-new { background: var(--primary); color: var(--surface-panel); font-weight: 700; }
  .sa-last { border: 1px solid var(--border-strong); color: var(--muted); }
</style>
