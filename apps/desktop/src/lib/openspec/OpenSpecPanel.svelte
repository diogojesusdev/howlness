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
import type { StoreSection } from './OpenSpecStore.svelte';
import ChecksStrip from './ChecksStrip.svelte';
import ChangeReviewsSection from './ChangeReviewsSection.svelte';
import LocalEnvSection from './LocalEnvSection.svelte';
import ChangeLogView from './ChangeLogView.svelte';
import StoreVersion from './StoreVersion.svelte';
import { fmtUsd } from '../format';
import NewChangeDialog from './NewChangeDialog.svelte';
import OpenSpecStore from './OpenSpecStore.svelte';
import OrchestratorButton from './OrchestratorButton.svelte';
import TaskChecklist from './TaskChecklist.svelte';
import ShippedStages from './ShippedStages.svelte';
import { needsByChange } from './needs';
import { ChangeWatch, checkNames, fetchChecks, fetchOverview, onOpenSpecChanged, tickTask } from './openspec.svelte';
import './openspec.css';

type PanelTab = 'change' | 'code' | 'sessions' | 'store';
const TABS: Array<{ id: PanelTab; label: string; title: string }> = [
  { id: 'change', label: 'Change', title: 'Where the change stands, what runs next, its artifacts and missing tasks' },
  { id: 'code', label: 'Code', title: 'Repos, checks, code reviews and the local and feature environments' },
  { id: 'sessions', label: 'Sessions', title: 'The sessions of the change and its log' },
  { id: 'store', label: 'Store', title: 'Specs, validation, settings and memory of the whole openspec/ folder' },
];

/**
 * The OpenSpec side panel of the Sessions tab, so the change is right there
 * while the user works with its sessions. A change picker, then tabs that group
 * what belongs together: Change (where it stands and what can run next, the
 * review verdict, the artifacts, and a "Tasks: x/y" card that lists only the
 * missing tasks when clicked), Code (repos, checks, reviews, environments),
 * Sessions (by stage, and the log) and Store (specs, validate, settings,
 * memory: not tied to one change). The selected change follows the active
 * session's tag, else the last pick for this folder, else the newest change;
 * `extras` renders at the end of the Code tab.
 */
let { scopeId, extras }: { scopeId: string; extras?: Snippet<[ChangeDetail]> } = $props();

const pickKey = (id: string) => `howlness.openspec.panel.change.${id}`;
const tabKey = (id: string) => `howlness.openspec.panel.tab.${id}`;
const collapsedKey = (id: string) => `howlness.openspec.panel.collapsed.${id}`;
const sizeKey = (id: string) => `openspec-panel.${id}`;

let overview = $state<OpenSpecOverview | null>(null);
let overviewError = $state<string | null>(null);
let pick = $state<string | null>(null);
let tab = $state<PanelTab>('change');
let storeSection = $state<StoreSection>('specs');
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
  const savedTab = localStorage.getItem(tabKey(id));
  tab = TABS.some((item) => item.id === savedTab) ? (savedTab as PanelTab) : 'change';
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
  if (pick && (changes.some((change) => change.id === pick) || overview?.archived.some((change) => change.id === pick))) return pick;
  return changes[0]?.id ?? null;
});

$effect(() => {
  const change = selected;
  if (!change) return;
  return watch.attach(scopeId, change);
});

/** Sessions per change that wait for the user (a question or an approval), from the live session list. */
const needs = $derived(needsByChange(store.app?.sessions ?? [], scopeId));
const othersNeeding = $derived([...needs.keys()].filter((change) => change !== selected && overview?.changes.some((item) => item.id === change)));

const detail = $derived(watch.detail && watch.detail.id === selected ? watch.detail : null);
const tasksDoc = $derived(detail?.taskList ? detail.documents.find((doc) => doc.path === detail.taskList!.path) ?? null : null);
/** Documents of the change no artifact covers (notes and the like), which the old full tab listed as tabs of their own. */
const extraDocs = $derived.by(() => {
  if (!detail) return [];
  const covered = new Set(detail.artifacts.flatMap((item) => item.paths));
  if (detail.humanSummary?.exists) covered.add(detail.humanSummary.path);
  return detail.documents.filter((doc) => !covered.has(doc.path) && !(detail.humanSummary?.exists && doc.name === 'summary.md'));
});

// The step menus leave out what the Checks strip offers. The strip lives in the Code tab, so read the
// change's check names here too: otherwise the menus list the checks until the Code tab was opened once.
$effect(() => {
  const id = scopeId;
  const change = detail?.id;
  if (!change || checkNames.names(id, change).length > 0) return;
  let alive = true;
  fetchChecks(id, change).then((report) => {
    if (alive) checkNames.set(id, change, report.checks.map((check) => check.name));
  }, () => {});
  return () => { alive = false; };
});

function choose(change: string, remember = true) {
  pick = change;
  if (remember) localStorage.setItem(pickKey(scopeId), change);
}

function setCollapsed(value: boolean) {
  collapsed = value;
  localStorage.setItem(collapsedKey(scopeId), value ? '1' : '0');
}

function setTab(next: PanelTab) {
  tab = next;
  localStorage.setItem(tabKey(scopeId), next);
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
  {#if !change.archived}<ChangeRepos {scopeId} change={change.name} />{/if}
  <ChecksStrip {scopeId} detail={change} />
  <ShippedStages {scopeId} compact />
  {#if !change.archived}<ChangeReviewsSection {scopeId} change={change.name} />{/if}
  {#if !change.archived}<LocalEnvSection {scopeId} change={change.name} featureEnv={change.actions.find((action) => action.name === 'Feature env') ?? null} />{/if}
  {#if extras}{@render extras(change)}{/if}
{/snippet}

{#snippet picker(data: OpenSpecOverview)}
  <label class="os-field">
    <span class="os-field-label">Change
      {#if selected && needs.get(selected)}
        <span class="os-needs-badge" title="A session of this change waits for your answer or approval">
          <Icon name="message-circle-question" size={11} />needs you{needs.get(selected)! > 1 ? ` · ${needs.get(selected)}` : ''}
        </span>
      {/if}
    </span>
    <select aria-label="Change" value={selected ?? ''} onchange={(event) => choose(event.currentTarget.value)}>
      {#each data.changes as change (change.id)}
        <option value={change.id}>{needs.get(change.id) ? '● ' : ''}{change.id} · {change.label}{change.tasks ? ` · ${change.tasks.done}/${change.tasks.total}` : ''}{needs.get(change.id) ? ' · needs you' : ''}</option>
      {/each}
      {#if data.archived.length > 0}
        <optgroup label="Archived">
          {#each data.archived as change (change.id)}<option value={change.id}>{change.name}{change.archivedOn ? ` · ${change.archivedOn}` : ''}</option>{/each}
        </optgroup>
      {/if}
    </select>
  </label>
  {#if data.schema.error}
    <div class="os-banner warn small" role="status">{data.schema.error}</div>
  {/if}
  {#if othersNeeding.length}
    <div class="os-needs-row" role="group" aria-label="Other changes that need you">
      {#each othersNeeding as change (change)}
        <button type="button" class="os-needs-badge" title={`Show ${change}: a session waits for you`} onclick={() => choose(change)}>
          <Icon name="message-circle-question" size={11} />{change} needs you
        </button>
      {/each}
    </div>
  {/if}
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
      <button type="button" class="ws-btn-tiny ws-btn-icon" title="Hide the panel" aria-label="Hide the OpenSpec panel" onclick={() => setCollapsed(true)}>
        <Icon name="chevron-right" size={12} />
      </button>
    </header>
    <div class="ws-tabs os-panel-tabs" role="tablist" aria-label="OpenSpec panel">
      {#each TABS as item (item.id)}
        <button type="button" role="tab" class="ws-tab" class:active={tab === item.id} aria-selected={tab === item.id} title={item.title} onclick={() => setTab(item.id)}>
          {item.label}
          {#if item.id === 'sessions' && detail && detail.sessions.length > 0}<span class="ws-tab-badge">{detail.sessions.length}</span>{/if}
        </button>
      {/each}
    </div>
    <div class="os-panel-body" role="tabpanel">
      {#if overviewError}
        <div class="os-banner err" role="alert">{overviewError}</div>
      {:else if !overview}
        <p class="ws-faint small"><Spinner size={11} /> Reading openspec/…</p>
      {:else if tab === 'store'}
        <OpenSpecStore {scopeId} change={selected} bind:section={storeSection} onOpenChange={(id) => { choose(id); setTab('change'); }} />
      {:else if overview.changes.length === 0 && overview.archived.length === 0}
        <p class="ws-faint small">No active changes. Start one with <strong>New change</strong>.</p>
      {:else}
        {@render picker(overview)}
        {#if selected}
          {#if tab === 'change'}
            {#if detail}
              <div class="os-panel-title-line" title={detail.path}>{detail.title}{#if detail.cost && detail.cost.total > 0}<span class="os-cost-total" title={`What this change's sessions cost so far (${fmtUsd(detail.cost.other)} outside the steps)`}>{fmtUsd(detail.cost.total)}</span>{/if}</div>
            {/if}
            <ChangeProgress {scopeId} change={selected} detail={detail} compact />
            {#if detail}
              {#if detail.review}
                <div class={`os-verdict-line ${detail.review.passed ? 'ok' : 'warn'}`}>
                  <Icon name={detail.review.passed ? 'shield-check' : 'shield-alert'} size={12} />
                  review {detail.review.verdict ?? 'has no verdict'} · CHANGES_APPLIED {detail.review.changesApplied ?? '—'}
                </div>
              {/if}
              {#if detail.taskList}
                <TaskChecklist list={detail.taskList} collapsible onToggle={detail.archived ? undefined : toggleTask} />
              {/if}
              <div class="os-panel-section">Artifacts</div>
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
                {#each extraDocs as doc (doc.path)}
                  <button type="button" class="os-chip" title={`Open ${doc.path}`} onclick={() => (artifact = doc.path)}>{doc.name.replace(/\.md$/, '')}</button>
                {/each}
              </div>
              {#if !detail.archived}<OrchestratorButton {scopeId} change={detail.name} />{/if}
            {/if}
          {:else if !detail}
            <p class="ws-faint small"><Spinner size={11} /> Reading the change…</p>
          {:else if tab === 'code'}
            <div class="os-progress-block">{@render panelExtras(detail)}</div>
          {:else}
            <ChangeSessions {detail} onOpen={(id) => void store.openSession(scopeId, id)} />
            <ChangeLogView {scopeId} {detail} />
          {/if}
        {/if}
      {/if}
    </div>
  </aside>
{/if}

{#if creating}
  <NewChangeDialog {scopeId} onClose={() => (creating = false)} onCreated={(change) => choose(change)} />
{/if}
{#if artifact && detail}
  <ArtifactOverlay {scopeId} {detail} {artifact} onClose={() => (artifact = null)} onReload={() => watch.load()} />
{/if}
