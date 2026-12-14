<script module lang="ts">
  const seen = new Map<string, unknown[]>();
</script>

<script lang="ts">
import Button from '../ui/Button.svelte';
import type { ScopeGitRepo } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import ScmColumn from './ScmColumn.svelte';
import Spinner from './Spinner.svelte';

/**
 * The Source control tab: one column per repo of the active OpenSpec change
 * (side by side, each scrolling on its own); with no active change, the
 * workspace's own repo as a single column.
 */
let {
  scopeId,
  repos,
  change = null,
  onRefresh,
  onOpenSession,
}: {
  scopeId: string;
  repos: ScopeGitRepo[] | null;
  change?: string | null;
  onRefresh: () => Promise<void>;
  onOpenSession: (sessionId: string) => void;
} = $props();

interface ChangeColumn {
  name: string;
  self: boolean;
  scopeId: string | null;
  dir: string | null;
  note: string | null;
  repo: ScopeGitRepo | null;
}

const POLL_MS = 15_000;
let columns = $state<ChangeColumn[] | null>(null);
let error = $state<string | null>(null);
let refreshing = $state(false);

async function loadChange(name: string, id: string, isCurrent: () => boolean) {
  try {
    const data = await api.cachedGet<{ columns: ChangeColumn[] }>(`/api/scopes/${id}/openspec/changes/${encodeURIComponent(name)}/git`, POLL_MS);
    if (!isCurrent()) return;
    seen.set(`${id}/${name}`, data.columns);
    if (JSON.stringify(data.columns) !== JSON.stringify(columns)) columns = data.columns;
    error = null;
  } catch (cause) {
    if (isCurrent()) error = cause instanceof Error ? cause.message : String(cause);
  }
}

$effect(() => {
  const name = change;
  const id = scopeId;
  // Re-opening the tab shows the last columns at once and refreshes them in place.
  columns = name && id ? (seen.get(`${id}/${name}`) as ChangeColumn[] | undefined) ?? null : null;
  error = null;
  if (!name || !id) return;
  let live = true;
  const isCurrent = () => live;
  void loadChange(name, id, isCurrent);
  const timer = setInterval(() => { if (!document.hidden && store.tab === 'workspace') void loadChange(name, id, isCurrent); }, POLL_MS);
  return () => { live = false; clearInterval(timer); };
});

// With no change (or a change whose repos cannot be read) the workspace's own checkout is the one column.
const own = $derived((repos ?? []).filter((item) => !(item.error && /not a git/i.test(item.error))));
const ownRepo = $derived(own.find((item) => !item.sessionId) ?? own[0] ?? null);
const useChange = $derived(!!change && !!columns && columns.length > 0);
const specsCol = $derived(useChange && ownRepo && !ownRepo.sessionId && !columns!.some((col) => col.self)
  ? { key: 'specs', name: `${ownRepo.repo ?? ownRepo.path.split(/[\\/]/).filter(Boolean).pop() ?? 'specs'} · specs`, scopeId, checkout: 'clone', repo: ownRepo, note: null as string | null }
  : null);
const baseCols = $derived(useChange
  ? columns!.map((col) => ({
      key: col.name,
      name: col.name,
      scopeId: col.scopeId ?? scopeId,
      checkout: col.self ? 'clone' : `dir:${col.dir ?? ''}`,
      repo: col.repo,
      note: col.note,
    }))
  : ownRepo
    ? [{ key: 'own', name: ownRepo.repo ?? ownRepo.path.split(/[\\/]/).filter(Boolean).pop() ?? 'repo', scopeId, checkout: ownRepo.sessionId ?? 'clone', repo: ownRepo, note: null as string | null }]
    : []);
// The workspace's own repo (a store's specs) comes first, left of the code repos of the change.
const cols = $derived(specsCol ? [specsCol, ...baseCols] : baseCols);
const loading = $derived((change ? columns === null && !error : false) || (!useChange && repos === null));

async function refresh() {
  refreshing = true;
  try {
    api.invalidateReads(`/api/scopes/${scopeId}/openspec/`);
    await onRefresh();
    if (change) await loadChange(change, scopeId, () => true);
  } finally {
    refreshing = false;
  }
}
</script>

<div class="scm">
  <div class="scm-bar">
    <span class="ws-faint small">{useChange ? `${cols.length} ${cols.length === 1 ? 'repo' : 'repos'} of change ${change}` : 'This workspace'}</span>
    <span class="grow"></span>
    <Button class={` ${refreshing ? 'is-busy' : ''}`} disabled={refreshing} onclick={refresh}>
      {#if refreshing}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={13} />{/if}
      Refresh
    </Button>
  </div>
  {#if error}<div class="banner banner-error small">{error}</div>{/if}
  {#if loading}
    <p class="ws-faint small"><Spinner size={11} /> Reading the repos…</p>
  {:else if cols.length === 0}
    <p class="ws-faint small">Nothing checked out yet, or this folder is not a git repository. Start a session to create the app's clone or a worktree.</p>
  {:else}
    <div class="scm-cols" style={`--scm-n:${cols.length}`}>
      {#each cols as col (col.key)}
        <ScmColumn name={col.name} scopeId={col.scopeId} checkout={col.checkout} repo={col.repo} note={col.note}
          currentScopeId={scopeId} {onRefresh} {onOpenSession} />
      {/each}
    </div>
  {/if}
</div>
