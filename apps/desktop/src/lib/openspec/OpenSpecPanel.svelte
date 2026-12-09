<script lang="ts">
import type { Snippet } from 'svelte';
import type { ChangeDetail, OpenSpecOverview } from '@howlness/protocol';
import { readSize, writeSize } from '../layout';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import ResizeHandle from '../components/ResizeHandle.svelte';
import Spinner from '../components/Spinner.svelte';
import ArtifactOverlay from './ArtifactOverlay.svelte';
import ChangeProgress from './ChangeProgress.svelte';
import ChangeRepos from './ChangeRepos.svelte';
import ChangeSessions from './ChangeSessions.svelte';
import ChecksStrip from './ChecksStrip.svelte';
import ChangeReviewsSection from './ChangeReviewsSection.svelte';
import LocalEnvSection from './LocalEnvSection.svelte';
import ChangeLogView from './ChangeLogView.svelte';
import StoreVersion from './StoreVersion.svelte';
import { fmtUsd } from '../format';
import NewChangeDialog from './NewChangeDialog.svelte';
import OrchestratorButton from './OrchestratorButton.svelte';
import TaskChecklist from './TaskChecklist.svelte';
import MemorySection from './MemorySection.svelte';
import ShippedStages from './ShippedStages.svelte';
import { needsByChange } from './needs';
import { archiveEarlier, ChangeWatch, fetchOverview, onOpenSpecChanged, openspec, tickTask } from './openspec.svelte';

/**
 * The OpenSpec side panel of the Sessions tab, so the change is right there
 * while the user works with its sessions: a change picker, where the change
 * stands and what can run next (ChangeProgress), the review verdict, the
 * tickable tasks, the artifacts (opened in an overlay, without leaving the tab)
 * and the change's sessions by stage. The selected change follows the active
 * session's tag, else the last pick for this folder, else the newest change.
 * Right after the progress block come the change's orchestrator and its code
 * checks (Phase 3); `extras` renders after those.
 */
let { scopeId, extras }: { scopeId: string; extras?: Snippet<[ChangeDetail]> } = $props();

const pickKey = (id: string) => `howlness.openspec.panel.change.${id}`;
const collapsedKey = (id: string) => `howlness.openspec.panel.collapsed.${id}`;
const sizeKey = (id: string) => `openspec-panel.${id}`;

let overview = $state<OpenSpecOverview | null>(null);
let overviewError = $state<string | null>(null);
let pick = $state<string | null>(null);
let collapsed = $state(false);
let width = $state(360);
let creating = $state(false);
let artifact = $state<string | null>(null);
const watch = new ChangeWatch();

async function loadOverview(id: string) {
  try {
    const next = await fetchOverview(id);
    if (id !== scopeId) return;
    overview = next;
    overviewError = null;
  } catch (error) {
    if (id === scopeId) overviewError = error instanceof Error ? error.message : String(error);
  }
}

// Per-folder memory: the last pick, collapsed or not, and the width.
$effect(() => {
  const id = scopeId;
  overview = null;
  pick = localStorage.getItem(pickKey(id));
  collapsed = localStorage.getItem(collapsedKey(id)) === '1';
  width = readSize(sizeKey(id), 360, 280, 720);
  void loadOverview(id);
  return onOpenSpecChanged(id, () => void loadOverview(id), 250);
});

// A session started for a change brings its change into view (once per session, so a manual pick sticks).
let followed = '';
$effect(() => {
  const session = store.activeSession;
  const change = session?.scopeId === scopeId ? session.openspec?.change : null;
  const key = change ? `${session!.id}|${change}` : '';
  if (key === followed) return;
  followed = key;
  if (change) choose(change, false);
});

const selected = $derived.by(() => {
  const changes = overview?.changes ?? [];
  if (pick && changes.some((change) => change.id === pick)) return pick;
  return changes[0]?.id ?? null;
});

$effect(() => {
  const change = selected;
  if (!change) return;
  return watch.attach(scopeId, change);
});

// Finished sessions that are no longer part of the conversation are put away (Archived), as MAI's Sessions tab did.
$effect(() => {
  void archiveEarlier(scopeId);
});

/** Sessions per change that wait for the user (a question or an approval), from the live session list. */
const needs = $derived(needsByChange(store.app?.sessions ?? [], scopeId));
const othersNeeding = $derived([...needs.keys()].filter((change) => change !== selected && overview?.changes.some((item) => item.id === change)));

const detail = $derived(watch.detail && watch.detail.id === selected ? watch.detail : null);
const tasksDoc = $derived(detail?.taskList ? detail.documents.find((doc) => doc.path === detail.taskList!.path) ?? null : null);

function choose(change: string, remember = true) {
  pick = change;
  if (remember) localStorage.setItem(pickKey(scopeId), change);
}

function setCollapsed(value: boolean) {
  collapsed = value;
  localStorage.setItem(collapsedKey(scopeId), value ? '1' : '0');
}

function openInTab() {
  if (selected) void openspec.open({ kind: 'change', id: selected });
  store.scopeView = 'openspec';
}

async function toggleTask(line: number, done: boolean) {
  if (!detail || !tasksDoc) return;
  try {
    await tickTask(scopeId, detail.id, line, done, tasksDoc.etag);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
  await watch.load();
}

const chipBadge = (id: string): string | null => {
  const info = detail?.artifacts.find((item) => item.id === id);
  if (!info) return null;
  if (id === 'tasks' && info.total) return `${info.done ?? 0}/${info.total}`;
  if (id === 'specs' && detail?.deltas.length) return `Δ${detail.deltas.length}`;
  return null;
};
</script>

{#snippet panelExtras(change: ChangeDetail)}
  {#if !change.archived}
    <div class="os-orch-row">
      <OrchestratorButton {scopeId} change={change.name} />
    </div>
    <ChangeRepos {scopeId} change={change.name} />
  {/if}
  <ChecksStrip {scopeId} detail={change} />
  <ShippedStages {scopeId} compact />
  {#if !change.archived}<ChangeReviewsSection {scopeId} change={change.name} />{/if}
  {#if !change.archived}<LocalEnvSection {scopeId} change={change.name} featureEnv={change.actions.find((action) => action.name === 'Feature env') ?? null} />{/if}
  {#if extras}{@render extras(change)}{/if}
{/snippet}

{#if collapsed}
  <aside class="os-panel collapsed" aria-label="OpenSpec">
    <button type="button" class="os-panel-expand" title="Show the OpenSpec panel" aria-label="Show the OpenSpec panel" onclick={() => setCollapsed(false)}>
      <Icon name="layers" size={14} /><span>OpenSpec</span>
    </button>
  </aside>
{:else}
  <ResizeHandle class="os-panel-div" value={width} min={280} max={720} invert label="Resize the OpenSpec panel"
    onchange={(value) => { width = value; writeSize(sizeKey(scopeId), value); }} />
  <aside class="os-panel" style={`width:${width}px`} aria-label="OpenSpec">
    <header class="os-panel-head">
      <Icon name="layers" size={13} />
      <span class="os-panel-title">OpenSpec</span>
      <StoreVersion {scopeId} compact />
      <span class="grow"></span>
      <button type="button" class="ws-btn-tiny" title="Start a new change with Propose" onclick={() => (creating = true)}>
        <Icon name="plus" size={12} />New change
      </button>
      <button type="button" class="ws-btn-tiny ws-btn-icon" title="Open in the OpenSpec tab" aria-label="Open in the OpenSpec tab" onclick={openInTab}>
        <Icon name="maximize-2" size={12} />
      </button>
      <button type="button" class="ws-btn-tiny ws-btn-icon" title="Hide the panel" aria-label="Hide the OpenSpec panel" onclick={() => setCollapsed(true)}>
        <Icon name="chevron-right" size={12} />
      </button>
    </header>
    <div class="os-panel-body">
      {#if overviewError}
        <div class="os-banner err" role="alert">{overviewError}</div>
      {:else if !overview}
        <p class="ws-faint small"><Spinner size={11} /> Reading openspec/…</p>
      {:else if overview.changes.length === 0}
        <p class="ws-faint small">No active changes. Start one with <strong>New change</strong>.</p>
      {:else}
        <label class="os-field">
          <span class="os-field-label">Change
            {#if selected && needs.get(selected)}
              <span class="os-needs-badge" title="A session of this change waits for your answer or approval">
                <Icon name="message-circle-question" size={11} />needs you{needs.get(selected)! > 1 ? ` · ${needs.get(selected)}` : ''}
              </span>
            {/if}
          </span>
          <select aria-label="Change" value={selected ?? ''} onchange={(event) => choose(event.currentTarget.value)}>
            {#each overview.changes as change (change.id)}
              <option value={change.id}>{needs.get(change.id) ? '● ' : ''}{change.id} · {change.label}{change.tasks ? ` · ${change.tasks.done}/${change.tasks.total}` : ''}{needs.get(change.id) ? ' · needs you' : ''}</option>
            {/each}
          </select>
        </label>
        {#if othersNeeding.length}
          <div class="os-needs-row" role="group" aria-label="Other changes that need you">
            {#each othersNeeding as change (change)}
              <button type="button" class="os-needs-badge" title={`Show ${change}: a session waits for you`} onclick={() => choose(change)}>
                <Icon name="message-circle-question" size={11} />{change} needs you
              </button>
            {/each}
          </div>
        {/if}
        {#if selected}
          {#if detail}
            <div class="os-panel-title-line" title={detail.path}>{detail.title}{#if detail.cost && detail.cost.total > 0}<span class="os-cost-total" title={`What this change's sessions cost so far (${fmtUsd(detail.cost.other)} outside the steps)`}>{fmtUsd(detail.cost.total)}</span>{/if}</div>
          {/if}
          <ChangeProgress {scopeId} change={selected} detail={detail} compact after={panelExtras} />
          {#if detail}
            {#if detail.review}
              <div class={`os-verdict-line ${detail.review.passed ? 'ok' : 'warn'}`}>
                <Icon name={detail.review.passed ? 'shield-check' : 'shield-alert'} size={12} />
                review {detail.review.verdict ?? 'has no verdict'} · CHANGES_APPLIED {detail.review.changesApplied ?? '—'}
              </div>
            {/if}
            <div class="os-chips" role="group" aria-label="Artifacts">
              {#each detail.artifacts as item (item.id)}
                <button type="button" class="os-chip" class:missing={!item.present} disabled={!item.present}
                  title={item.present ? `Open ${item.paths.join(', ')}` : `Not written yet (${item.generates})`} onclick={() => (artifact = item.id)}>
                  {item.id}{#if chipBadge(item.id)}<span class="os-arttab-badge">{chipBadge(item.id)}</span>{/if}
                </button>
              {/each}
              {#if detail.humanSummary?.exists}
                <button type="button" class="os-chip" class:stale={detail.humanSummary.stale} onclick={() => (artifact = 'summary')}
                  title={detail.humanSummary.stale ? `Open ${detail.humanSummary.path} (out of date: the artifacts changed after it was written; run Summary again)` : `Open ${detail.humanSummary.path}`}>
                  summary{#if detail.humanSummary.stale}<span class="os-chip-note">out of date</span>{/if}
                </button>
              {/if}
            </div>
            {#if detail.taskList}
              <TaskChecklist list={detail.taskList} onToggle={toggleTask} />
            {/if}
            <div class="os-panel-section">Sessions · {detail.sessions.length}</div>
            <ChangeSessions {detail} onOpen={(id) => void store.openSession(scopeId, id)} />
            <ChangeLogView {scopeId} {detail} />
          {/if}
        {/if}
      {/if}
      {#if overview}<MemorySection {scopeId} />{/if}
    </div>
  </aside>
{/if}

{#if creating}
  <NewChangeDialog {scopeId} onClose={() => (creating = false)} onCreated={(change) => choose(change)} />
{/if}
{#if artifact && detail}
  <ArtifactOverlay {scopeId} {detail} {artifact} onClose={() => (artifact = null)} onReload={() => watch.load()} />
{/if}
