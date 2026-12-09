<script lang="ts">
import type { ChangeSummary, OpenSpecOverview, OpenSpecPrs } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import { fetchChangePrs, openspec, type OpenSpecView } from './openspec.svelte';

/** Active changes with their stage, task progress and pull request, archived ones folded, then the specs. */
let { overview, view, onOpen }: { overview: OpenSpecOverview; view: OpenSpecView; onOpen: (view: OpenSpecView) => void } = $props();

let showArchived = $state(false);
let prs = $state<OpenSpecPrs['changes']>({});

// The pull request of each change's branch (asked after the list shows: gh can be slow); again whenever the list is read.
$effect(() => {
  const scopeId = openspec.scopeId;
  void overview;
  if (!scopeId) return;
  let alive = true;
  fetchChangePrs(scopeId).then((result) => { if (alive) prs = result.changes; }, () => { if (alive) prs = {}; });
  return () => { alive = false; };
});

const isOn = (kind: 'change' | 'spec', id: string) => view?.kind === kind && view.id === id;
const progress = (change: ChangeSummary) => (change.tasks ? `${change.tasks.done}/${change.tasks.total}` : null);
</script>

{#snippet changeRow(change: ChangeSummary)}
  <button type="button" class="os-row" class:on={isOn('change', change.id)} aria-current={isOn('change', change.id) ? 'true' : undefined}
    title={`${change.title} (${change.path})`} onclick={() => onOpen({ kind: 'change', id: change.id })}>
    <span class={`os-step-dot s${change.stepIndex}`} aria-hidden="true"></span>
    <span class="os-row-main">
      <span class="os-row-title">{change.archived ? change.name : change.id}</span>
      <span class="os-row-sub">{[change.archived ? change.archivedOn : change.label, change.title !== change.name && change.title !== change.id ? change.title : null].filter(Boolean).join(' · ')}</span>
    </span>
    {#if change.review && !change.archived}
      <span class={`os-verdict ${change.review.passed ? 'ok' : 'warn'}`} title={`Review: ${change.review.verdict ?? 'no verdict yet'}`}>
        <Icon name={change.review.passed ? 'shield-check' : 'shield-alert'} size={12} />
      </span>
    {/if}
    {#if !change.archived && prs[change.id]?.pr}
      {@const pr = prs[change.id]!.pr!}
      <span class="hl-chip info os-row-pr" title={`#${pr.number} ${pr.title} (${pr.draft ? 'draft' : pr.state.toLowerCase()}) on ${prs[change.id]!.branch}`}>
        <Icon name="git-pull-request" size={11} />#{pr.number}
      </span>
    {/if}
    {#if progress(change)}
      <span class="os-row-count" class:done={change.tasks!.done === change.tasks!.total} aria-label={`tasks ${progress(change)}`}>{progress(change)}</span>
    {/if}
  </button>
{/snippet}

<nav class="os-list" aria-label="OpenSpec changes">
  <div class="os-list-head">
    <span class="hl-git-name">Changes · {overview.changes.length}</span>
  </div>
  {#if overview.changes.length === 0}
    <p class="ws-faint small os-pad">No active changes in openspec/changes.</p>
  {/if}
  {#each overview.changes as change (change.id)}{@render changeRow(change)}{/each}

  {#if overview.archived.length > 0}
    <button type="button" class="os-fold" aria-expanded={showArchived} onclick={() => (showArchived = !showArchived)}>
      <Icon name={showArchived ? 'chevron-down' : 'chevron-right'} size={12} />Archived ({overview.archived.length})
    </button>
    {#if showArchived}
      {#each overview.archived as change (change.id)}{@render changeRow(change)}{/each}
    {/if}
  {/if}

  <div class="os-list-head os-list-specs">
    <span class="hl-git-name">Specs · {overview.specs.length}</span>
  </div>
  {#if overview.specs.length === 0}
    <p class="ws-faint small os-pad">No capabilities in openspec/specs yet.</p>
  {/if}
  {#each overview.specs as spec (spec.id)}
    <button type="button" class="os-row" class:on={isOn('spec', spec.id)} aria-current={isOn('spec', spec.id) ? 'true' : undefined}
      onclick={() => onOpen({ kind: 'spec', id: spec.id })}>
      <Icon name="file-text" size={13} />
      <span class="os-row-main"><span class="os-row-title">{spec.id}</span></span>
      <span class="os-row-count" title="Requirements">{spec.requirements}</span>
    </button>
  {/each}
</nav>
