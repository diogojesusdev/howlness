<script lang="ts">
import type { ChangeLog, OpenSpecOverview, OpenSpecStep } from '@howlness/protocol';
import { readSize, writeSize } from '../layout';
import { store } from '../store.svelte';
import { fmtCredits } from '../format';
import Icon from '../components/Icon.svelte';
import ResizeHandle from '../components/ResizeHandle.svelte';
import Spinner from '../components/Spinner.svelte';
import ArtifactOverlay from './ArtifactOverlay.svelte';
import ChangeCredits from './ChangeCredits.svelte';
import ChangeProgress from './ChangeProgress.svelte';
import ChangeRepos from './ChangeRepos.svelte';
import ChecksStrip from './ChecksStrip.svelte';
import FilesRow from './FilesRow.svelte';
import NewChangeDialog from './NewChangeDialog.svelte';
import TaskChecklist from './TaskChecklist.svelte';
import { needsByChange } from './needs';
import { ChangeWatch, checkNames, fetchChangeLog, fetchChecks, fetchOverview, onOpenSpecChanged } from './openspec.svelte';
import { progressView } from './progress.svelte';
import './openspec.css';

/**
 * MAI Workstation's "OpenSpec progress" column, on the right of the chat in an
 * OpenSpec folder's Sessions tab: everything about the change at once, no
 * tabs. The step rail with Next, then a Code row (per repo: its checkout,
 * environment and what its pull request asks), a Checks row, the change's files folded in one row and the task
 * bar. The column can be resized and hidden to a strip; both are remembered
 * per folder. The change follows the active session's tag, else the last
 * pick for this folder, else the newest change.
 */
let { scopeId }: { scopeId: string } = $props();

const collapsedKey = (id: string) => `howlness.openspec.panel.collapsed.${id}`;
const sizeKey = (id: string) => `openspec-progress.${id}`;

let overview = $state<OpenSpecOverview | null>(null);
let overviewError = $state<string | null>(null);
let collapsed = $state(false);
let width = $state(330);
let creating = $state(false);
let artifact = $state<string | null>(null);
let log = $state<ChangeLog | null>(null);
/** Progress (the rail, code, checks, files) or Credits: remembered while the app runs. */
let tab = $state<'progress' | 'credits'>('progress');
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

$effect(() => {
  const id = scopeId;
  overview = null;
  collapsed = localStorage.getItem(collapsedKey(id)) === '1';
  width = readSize(sizeKey(id), 330, 260, 560);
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
  if (change) progressView.choose(scopeId, change, false);
});

const selected = $derived.by(() => {
  const changes = overview?.changes ?? [];
  const pick = progressView.pick(scopeId);
  if (pick && (changes.some((change) => change.id === pick) || overview?.archived.some((change) => change.id === pick))) return pick;
  return changes[0]?.id ?? null;
});

$effect(() => {
  const change = selected;
  if (!change) return;
  return watch.attach(scopeId, change);
});

const detail = $derived(watch.detail && watch.detail.id === selected ? watch.detail : null);

// The scope header and the Retro tab follow the change on screen.
$effect(() => {
  const summary = overview?.changes.find((change) => change.id === selected) ?? overview?.archived.find((change) => change.id === selected) ?? null;
  progressView.current = summary ? { scopeId, change: summary } : null;
});

/** Sessions per change that wait for the user (a question or an approval), from the live session list. */
const needs = $derived(needsByChange(store.app?.sessions ?? [], scopeId));
const othersNeeding = $derived([...needs.keys()].filter((change) => change !== selected && overview?.changes.some((item) => item.id === change)));

// The questions answered during each step: the 💬 bubbles of the rail.
// Only the id is read: a reloaded `detail` of the same change must not blank the bubbles.
const detailId = $derived(detail?.id ?? null);
$effect(() => {
  const id = scopeId;
  const change = detailId;
  log = null;
  if (!change) return;
  let alive = true;
  const load = () => fetchChangeLog(id, change).then((next) => { if (alive) log = next; }, () => {});
  void load();
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === change) void load(); }, 400);
  return () => { alive = false; stop(); };
});
const answered = $derived(Object.fromEntries((log?.steps ?? []).map((step) => [step.step, step.questions.length])) as Partial<Record<OpenSpecStep, number>>);
const qaStep = $derived(progressView.qa && progressView.qa.scopeId === scopeId && progressView.qa.change === detail?.id ? progressView.qa.step : null);

// The step menus leave out what the Checks row offers: read the change's check names once.
$effect(() => {
  const id = scopeId;
  const change = detailId;
  if (!change || checkNames.names(id, change).length > 0) return;
  let alive = true;
  fetchChecks(id, change).then((report) => {
    if (alive) checkNames.set(id, change, report.checks.map((check) => check.name));
  }, () => {});
  return () => { alive = false; };
});

function setCollapsed(value: boolean) {
  collapsed = value;
  localStorage.setItem(collapsedKey(scopeId), value ? '1' : '0');
}

const tasksOpen = $derived(!!detail?.artifacts.some((item) => item.id === 'tasks' && item.present));
const applying = $derived(!!detail?.activity.some((item) => item.step === 'Apply'));
</script>

{#if collapsed}
  <aside class="os-progress-col collapsed" aria-label="OpenSpec">
    <div class="hz-strip">
      <button type="button" class="hz-strip-btn" title="Show the OpenSpec progress" aria-label="Show the OpenSpec progress" aria-expanded="false" onclick={() => setCollapsed(false)}>
        <span aria-hidden="true">«</span>
        <span class="hz-strip-label">OpenSpec progress</span>
        {#if needs.size > 0}<span class="ws-count warn">{[...needs.values()].reduce((sum, n) => sum + n, 0)}</span>{/if}
      </button>
    </div>
  </aside>
{:else}
  <ResizeHandle class="os-progress-div" value={width} min={260} max={560} invert label="Resize the OpenSpec progress"
    onchange={(value) => { width = value; writeSize(sizeKey(scopeId), value); }} />
  <aside class="ws-rail os-progress-col" style={`--os-col-width:${width}px`} aria-label="OpenSpec">
    <div class="ws-panel-head">
      <button type="button" class="hz-collapse" title="Hide the OpenSpec progress" aria-label="Hide the OpenSpec progress" aria-expanded="true" onclick={() => setCollapsed(true)}>»</button>
      <span class="ws-panel-title">OpenSpec progress</span>
      <span class="grow"></span>
      <button type="button" class="ws-btn-tiny" title="Start a new change with Propose" onclick={() => (creating = true)}>+ New change</button>
    </div>
    <div class="ws-top">
      <div class="ws-progress-wrap">
        <section class="ws-progress" aria-label="OpenSpec progress">
          <div class="ws-progress-main">
            <div class="os-progress-actions">
              <button type="button" class="ws-btn-tiny ws-files-button" aria-pressed={store.scopeView === 'artifacts'}
                title="Browse the files of this change and the folder, validate, OpenSpec settings and memory" onclick={() => (store.scopeView = 'artifacts')}>📂 Files</button>
            </div>
            {#if overviewError}
              <div class="os-banner err" role="alert">{overviewError}</div>
            {:else if !overview}
              <p class="ws-faint small"><Spinner size={11} /> Reading openspec/…</p>
            {:else if overview.changes.length === 0 && overview.archived.length === 0}
              <p class="ws-faint small">No change yet. Start one with <strong>+ New change</strong>.</p>
            {:else}
              <div class="os-progress-stack">
                <label class="os-change-pick" title={detail?.path}>
                  <select aria-label="Change" value={selected ?? ''} onchange={(event) => progressView.choose(scopeId, event.currentTarget.value)}>
                    {#each overview.changes as change (change.id)}
                      <option value={change.id}>{needs.get(change.id) ? '● ' : ''}{change.id} · {change.label}{change.tasks ? ` ${change.tasks.done}/${change.tasks.total}` : ''}{needs.get(change.id) ? ' · needs you' : ''}</option>
                    {/each}
                    {#if overview.archived.length > 0}
                      <optgroup label="Archived">
                        {#each overview.archived as change (change.id)}<option value={change.id}>{change.name}{change.archivedOn ? ` · ${change.archivedOn}` : ''}</option>{/each}
                      </optgroup>
                    {/if}
                  </select>
                </label>
                {#if detail}
                  <div class="os-change-title" title={detail.path}>{detail.title}{#if needs.get(detail.id)}<span class="os-needs-badge" title="A session of this change waits for your answer">● needs you</span>{/if}
                  </div>
                {/if}
                {#if overview.schema.error}<div class="os-banner warn small" role="status">{overview.schema.error}</div>{/if}
                {#if othersNeeding.length}
                  <div class="os-needs-row" role="group" aria-label="Other changes that need you">
                    {#each othersNeeding as change (change)}
                      <button type="button" class="ws-tag warn ws-tag-button" aria-label={`${change} needs you`} title={`Show ${change}: a session waits for you`} onclick={() => progressView.choose(scopeId, change)}>
                        <span class="ws-ask-icon" aria-hidden="true">?</span>{change}
                      </button>
                    {/each}
                  </div>
                {/if}
                {#if detail}
                  <div class="os-tabs" role="tablist" aria-label="Change side bar">
                    <button type="button" role="tab" class="os-tab" class:on={tab === 'progress'} aria-selected={tab === 'progress'} onclick={() => (tab = 'progress')}>Progress</button>
                    <button type="button" role="tab" class="os-tab" class:on={tab === 'credits'} aria-selected={tab === 'credits'} onclick={() => (tab = 'credits')}
                      title="What this change's Copilot sessions spent">Credits{#if (detail.cost?.credits ?? 0) > 0}<span class="os-tab-count">{fmtCredits(detail.cost?.credits)}</span>{/if}</button>
                  </div>
                {/if}
                {#if detail && tab === 'credits'}
                  <ChangeCredits {scopeId} {detail} />
                {:else}
                {#if selected}
                  <ChangeProgress {scopeId} change={selected} {detail} compact qa={answered} {qaStep}
                    onQa={(step) => detail && progressView.toggleQa(scopeId, detail.id, step)}>
                    {#snippet beforeNext(shown)}
                      {#if shown.taskList && shown.taskList.total > 0}
                        <TaskChecklist list={shown.taskList} active={applying} onOpen={tasksOpen ? () => (artifact = 'tasks') : null} />
                      {/if}
                    {/snippet}
                  </ChangeProgress>
                {/if}
                {#if detail}
                  <ChecksStrip {scopeId} {detail} />
                  {#if !detail.archived}
                    <ChangeRepos {scopeId} change={detail.name} featureEnv={detail.actions.find((action) => action.name === 'Feature env') ?? null}>
                      {#snippet top()}<ChecksStrip {scopeId} {detail} />{/snippet}
                    </ChangeRepos>
                  {:else}
                    <ChecksStrip {scopeId} {detail} />
                  {/if}
                  <FilesRow {scopeId} {detail} onOpen={(id) => (artifact = id)} />
                {:else if selected && !watch.error}
                  <p class="ws-faint small"><Spinner size={11} /> Reading the change…</p>
                {/if}
                {/if}
              </div>
            {/if}
          </div>
        </section>
      </div>
    </div>
  </aside>
{/if}

{#if creating}
  <NewChangeDialog {scopeId} onClose={() => (creating = false)} onCreated={(change) => progressView.choose(scopeId, change)} />
{/if}
{#if artifact && detail}
  <ArtifactOverlay {scopeId} {detail} {artifact} onClose={() => (artifact = null)} onReload={() => watch.load()} />
{/if}
