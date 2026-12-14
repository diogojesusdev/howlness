<script lang="ts">
import Input from '../ui/Input.svelte';
import Select from '../ui/Select.svelte';
import type { RepoArtifact } from '@howlness/protocol';
import { markSeen, readSeen, unseenCount, writeSeen, type Seen } from '../artifactsSeen';
import { store } from '../store.svelte';
import ArtifactList from './ArtifactList.svelte';
import ArtifactViewer from './ArtifactViewer.svelte';
import Icon from './Icon.svelte';

/**
 * The repo's Artifacts tab: everything its sessions published (designs, mockups, prototypes, reports), kept by howlness
 * in its data folder, never in the repo. One collection per repo or folder, filterable by the session that made it.
 */
let { scopeId }: { scopeId: string } = $props();

const ALL = '';
const ORPHANS = '\u0000orphans';
let filter = $state(ALL);
let query = $state('');
let selectedId = $state<string | null>(null);
let seen = $state<Seen>({});

const all = $derived(store.artifactsScope === scopeId ? store.repoArtifacts : []);
const sessions = $derived.by(() => {
  const found = new Map<string, string>();
  for (const artifact of all) {
    if (artifact.sessionId && !artifact.orphan && !found.has(artifact.sessionId)) found.set(artifact.sessionId, artifact.sessionTitle ?? 'Untitled session');
  }
  return [...found].map(([id, title]) => ({ id, title }));
});
const hasOrphans = $derived(all.some((artifact) => artifact.orphan));
const list = $derived(all.filter((artifact) => {
  if (filter === ORPHANS ? !artifact.orphan : filter !== ALL && artifact.sessionId !== filter) return false;
  const needle = query.trim().toLowerCase();
  return !needle || `${artifact.title} ${artifact.summary ?? ''} ${artifact.filename}`.toLowerCase().includes(needle);
}));
const selected = $derived(all.find((artifact) => artifact.id === selectedId) ?? null);
const unseen = $derived(unseenCount(all, seen));

/** The prop as a value: a parent that rebuilds the object it reads it from must not re-run the reset below. */
const scopeKey = $derived(scopeId);
$effect(() => {
  const id = scopeKey;
  if (!id) return;
  seen = readSeen(id);
  selectedId = null;
  filter = ALL;
  void store.loadArtifacts(id);
});

// A link asked for one: show it, whatever the filter.
$effect(() => {
  const wanted = store.pendingArtifact;
  if (!wanted || wanted.panel) return;
  if (store.artifactsScope !== scopeId) return;
  if (!all.some((artifact) => artifact.id === wanted.id)) return;
  store.pendingArtifact = null;
  filter = ALL;
  query = '';
  selectedId = wanted.id;
});

// Nothing picked (or the picked one deleted): show the newest of the list.
$effect(() => {
  if (selectedId && all.some((artifact) => artifact.id === selectedId)) return;
  selectedId = list[0]?.id ?? null;
});

function seenNow(artifact: RepoArtifact): void {
  seen = markSeen(seen, artifact, all);
  writeSeen(scopeId, seen);
}
</script>

<div class="ra">
  <aside class="ra-side" aria-label="Artifacts of this repo">
    <header class="ra-head">
      <Icon name="artifact" size={14} />
      <h3>Artifacts</h3>
      <span class="ra-count" title={`${all.length} in this repo${unseen ? `, ${unseen} new` : ''}`}>{all.length}</span>
    </header>
    <div class="ra-filters">
      <Input type="search" placeholder="Filter by title" aria-label="Filter artifacts by title" bind:value={query} class="ws-input" />
      <Select options={[{ value: ALL, label: 'All sessions' }, ...sessions.map((session) => ({ value: session.id, label: session.title })), ...(hasOrphans ? [{ value: ORPHANS, label: 'Orphans (session deleted)' }] : [])]} value={filter} onchange={(next) => { filter = next; }} ariaLabel="Session" />
    </div>
    <div class="ra-list">
      {#if all.length === 0}
        <div class="ra-empty">
          <Icon name="artifact" size={22} />
          <p><strong>No artifacts yet.</strong></p>
          <p>Designs, mockups, prototypes and reports the agents make for you land here, kept by howlness outside the repo.</p>
        </div>
      {:else if list.length === 0}
        <div class="ra-empty"><p>Nothing matches.</p></div>
      {:else}
        <ArtifactList {list} {selectedId} {seen} showSession={filter === ALL} onPick={(artifact) => (selectedId = artifact.id)} />
      {/if}
    </div>
  </aside>
  <div class="ra-reader">
    {#if selected}
      <ArtifactViewer {scopeId} artifact={selected} onRead={seenNow} />
    {:else}
      <div class="ra-empty"><p>Pick an artifact to read it.</p></div>
    {/if}
  </div>
</div>

<style>
  .ra { display: flex; height: 100%; min-height: 0; min-width: 0; }
  .ra-side { display: flex; flex-direction: column; width: 300px; flex: none; min-height: 0; border-right: 1px solid var(--border); }
  .ra-head { display: flex; align-items: center; gap: 7px; padding: 8px 10px; border-bottom: 1px solid var(--border); color: var(--muted); }
  .ra-head h3 { margin: 0; font: 600 12.5px var(--sans); color: var(--text); }
  .ra-count { font: 11px var(--mono); color: var(--muted); border: 1px solid var(--border-strong); padding: 0 6px; line-height: 16px; }
  .ra-filters { display: grid; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--border); }
  .ra-filters :global(.ws-input) { width: 100%; min-width: 0; }
  .ra-list { flex: 1; min-height: 0; overflow-y: auto; }
  .ra-reader { display: flex; flex: 1; min-width: 0; min-height: 0; }
  .ra-empty { display: grid; gap: 4px; justify-items: center; align-content: center; flex: 1; padding: 24px 22px; text-align: center; color: var(--muted); font: 12.5px/1.5 var(--sans); }
  .ra-empty p { margin: 0; }
  .ra-empty strong { color: var(--text); }
</style>
