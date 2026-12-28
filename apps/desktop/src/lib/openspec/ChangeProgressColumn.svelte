<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import type { OpenSpecOverview } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import ArtifactOverlay from './ArtifactOverlay.svelte';
import ChangeProgress from './ChangeProgress.svelte';
import ChangeRepos from './ChangeRepos.svelte';
import ChecksStrip from './ChecksStrip.svelte';
import FilesRow from './FilesRow.svelte';
import RelatedPrs from './RelatedPrs.svelte';
import TaskChecklist from './TaskChecklist.svelte';
import { changeView } from './changePick';
import { needsByChange } from './needs';
import { ChangeWatch, checkNames, fetchChecks, fetchOverview, onOpenSpecChanged } from './openspec.svelte';
import { progressView } from './progress.svelte';
import { clarifyQuestions } from './clarifyQuestions';
import './openspec.css';
import { lastSeen, remember } from './lastSeen';

/**
 * Deprecated and not shown anywhere: OpenSpec Overview is the graph alone (ADR-0037, `ChangeGraphColumn`).
 *
 * The legacy tool's "OpenSpec progress" view: the body of the side panel's second tab, on the right of the chat in an
 * OpenSpec folder's Sessions tab. Everything about the change at once, no tabs of its own: the change's files folded
 * in one row at the top, then the step rail with Next and the task bar, a Checks row, and a Code row (per repo: its
 * checkout, environment and what its pull request asks).
 *
 * The panel around it (its header, tabs, collapse arrow and remembered width) is `components/RightPanel.svelte`; this
 * file draws the body only. The change follows the active session's tag, else the last pick for this folder, else the
 * newest change.
 */
let { scopeId }: { scopeId: string } = $props();

let overview = $state<OpenSpecOverview | null>(null);
let overviewError = $state<string | null>(null);
let artifact = $state<string | null>(null);
// Credits are no longer a tab of this column; the spend is still tracked and shown elsewhere (the session header, the footer's details).
const watch = new ChangeWatch();

async function loadOverview(id: string) {
  try {
    const next = await fetchOverview(id);
    if (id !== scopeId) return;
    overview = remember(`overview\n${id}`, next);
    overviewError = null;
  } catch (error) {
    if (id === scopeId) overviewError = error instanceof Error ? error.message : String(error);
  }
}

$effect(() => {
  const id = scopeId;
  overview = lastSeen<OpenSpecOverview>(`overview\n${id}`);
  void loadOverview(id);
  return onOpenSpecChanged(id, () => void loadOverview(id), 250);
});

// A session started for a change brings its change into view (once per session, so a manual pick sticks).
let followed = '';
$effect(() => {
  const session = store.activeSession;
  const change = session?.scopeId === scopeId ? store.sessionIndex.change(session) : null;
  const key = change ? `${session!.id}|${change}` : '';
  if (key === followed) return;
  followed = key;
  if (change) progressView.choose(scopeId, change, false);
});

const view = $derived(changeView(progressView.pick(scopeId), overview?.changes ?? null, overview?.archived ?? []));
const selected = $derived(view.id);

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
const needs = $derived(needsByChange(store.sessionIndex.all, scopeId, store.sessionIndex));
const othersNeeding = $derived([...needs.keys()].filter((change) => change !== selected && overview?.changes.some((item) => item.id === change)));

const detailId = $derived(detail?.id ?? null);
const clarifyText = $derived.by(() => {
  if (!detail) return '';
  const path = detail.artifacts.find((item) => item.id === 'clarify')?.paths[0];
  return detail.documents.find((doc) => path ? doc.path === path : doc.name === 'clarify.md')?.text ?? '';
});
const questions = $derived(clarifyQuestions(clarifyText));
$effect(() => {
  progressView.clarifications = detailId ? { scopeId, change: detailId, questions } : null;
  return () => { progressView.clarifications = null; };
});
const qaOpen = $derived(progressView.openQa?.scopeId === scopeId && progressView.openQa.change === detailId);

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

const tasksOpen = $derived(!!detail?.artifacts.some((item) => item.id === 'tasks' && item.present));
const applying = $derived(!!detail?.activity.some((item) => item.step === 'Apply'));
</script>

<div class="os-progress-col">
  <div class="ws-top">
    <div class="ws-progress-wrap">
      <section class="ws-progress" aria-label="OpenSpec progress">
        <div class="ws-progress-main">
          {#if overviewError && !overview}
            <div class="os-banner err" role="alert">{overviewError}</div>
          {:else if !overview}
            <Loading what="the change" />
          {:else if overview.changes.length === 0 && overview.archived.length === 0}
            <EmptyState line>No change yet. Ask the Workspace Master to create one, or use <strong>New change…</strong> in the workspace header above.</EmptyState>
          {:else if view.waiting}
            <EmptyState line>Waiting for <strong>{view.waiting}</strong>. It is not in the checked-out branch yet. Switch to its branch, or pick another change in the workspace header above.</EmptyState>
          {:else}
            <div class="os-progress-stack">
              {#if detail}
                <div class="os-change-title" data-tip-immediate data-tip={detail.path}>{detail.title}{#if needs.get(detail.id)}<span class="os-needs-badge" data-tip-immediate data-tip="A session of this change waits for your answer"><Icon name="message-circle-question" size={11} />needs you</span>{/if}
                </div>
              {/if}
              {#if overview.schema.error}<div class="os-banner warn small" role="status">{overview.schema.error}</div>{/if}
              {#if othersNeeding.length}
                <div class="os-needs-row" role="group" aria-label="Other changes that need you">
                  {#each othersNeeding as change (change)}
                    <button type="button" class="ws-tag warn ws-tag-button" aria-label={`${change} needs you`} data-tip-immediate data-tip={`Show ${change}: a session waits for you`} onclick={() => progressView.choose(scopeId, change)}>
                      <span class="ws-ask-icon" aria-hidden="true">?</span>{change}
                    </button>
                  {/each}
                </div>
              {/if}
              {#if detail}
                <FilesRow {scopeId} {detail} onOpen={(id) => (artifact = id)} />
              {/if}
              {#if selected}
                <ChangeProgress {scopeId} change={selected} {detail} compact qaCount={questions.length} {qaOpen}
                  onQa={() => detail && progressView.toggleQa(scopeId, detail.id)}>
                  {#snippet beforeNext(shown)}
                    {#if shown.taskList && shown.taskList.total > 0}
                      <TaskChecklist list={shown.taskList} active={applying} onOpen={tasksOpen ? () => (artifact = 'tasks') : null} />
                    {/if}
                  {/snippet}
                </ChangeProgress>
              {/if}
              {#if detail}
                {#if !detail.archived}
                  {#key `${scopeId}\n${detail.name}`}
                    <ChangeRepos {scopeId} change={detail.name} featureEnv={detail.actions.find((action) => action.name === 'K8s env') ?? null}>
                      {#snippet top()}<ChecksStrip {scopeId} {detail} />{/snippet}
                    </ChangeRepos>
                    <RelatedPrs {scopeId} change={detail.name} />
                  {/key}
                {:else}
                  <ChecksStrip {scopeId} {detail} />
                {/if}
              {/if}
            </div>
          {/if}
        </div>
      </section>
    </div>
  </div>
  </div>

{#if artifact && detail}
  <ArtifactOverlay {scopeId} {detail} {artifact} onClose={() => (artifact = null)} onReload={() => watch.load()} />
{/if}
