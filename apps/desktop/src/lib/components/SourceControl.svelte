<script lang="ts">
import IconButton from '../ui/IconButton.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import type { SourceColumn } from '../sourceControl';
import ScmColumn from './ScmColumn.svelte';

/**
 * The Source control tab: one column per repo of the OpenSpec change it shows (an
 * open change, or the newest archived one when none is open; side by side, each
 * scrolling on its own); with no change at all, the workspace's own repo as a
 * single column.
 */
let {
  columns,
  change = null,
  loading,
  error,
  onRefresh,
  onOpenSession,
}: {
  columns: SourceColumn[];
  change?: string | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onOpenSession: (sessionId: string) => void;
} = $props();

let refreshing = $state(false);

async function refresh() {
  refreshing = true;
  try {
    await onRefresh();
  } finally {
    refreshing = false;
  }
}
</script>

<div class="scm">
  <div class="scm-bar">
    <span class="ws-faint small">{change ? `${columns.length} ${columns.length === 1 ? 'repo' : 'repos'} of change ${change}` : 'This workspace'}</span>
    <span class="grow"></span>
    <IconButton quiet action="refresh" label="Refresh the repos" busy={refreshing} disabled={refreshing} onclick={refresh} />
  </div>
  {#if error}<div class="banner banner-error small">{error}</div>{/if}
  {#if loading}
    <Loading what="the repos" />
  {:else if columns.length === 0}
    <EmptyState line>Nothing checked out yet, or this folder is not a git repository. Start a session to create the app's clone or a worktree.</EmptyState>
  {:else}
    <div class="scm-cols" style={`--scm-n:${columns.length}`}>
      {#each columns as col (`${col.scopeId}:${col.key}:${col.checkout}`)}
        <ScmColumn name={col.name} displayName={col.displayName} remoteRepo={col.remoteRepo} scopeId={col.scopeId}
          checkout={col.checkout} repo={col.repo} pr={col.pr} note={col.note}
          onChanged={onRefresh} onCommentsChanged={onRefresh} {onOpenSession} />
      {/each}
    </div>
  {/if}
</div>
