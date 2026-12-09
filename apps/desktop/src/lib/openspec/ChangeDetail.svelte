<script lang="ts">
import type { ArtifactInfo, ChangeDetail, OpenSpecDocument } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import ArtifactDoc from './ArtifactDoc.svelte';
import ChangeProgress from './ChangeProgress.svelte';
import ChangeRepos from './ChangeRepos.svelte';
import ChangeSessions from './ChangeSessions.svelte';
import ChangeLogView from './ChangeLogView.svelte';
import ChecksStrip from './ChecksStrip.svelte';
import ChangeReviewsSection from './ChangeReviewsSection.svelte';
import LocalEnvSection from './LocalEnvSection.svelte';
import DeltaDiff from './DeltaDiff.svelte';
import OrchestratorButton from './OrchestratorButton.svelte';
import TaskChecklist from './TaskChecklist.svelte';
import { openspec, tickTask } from './openspec.svelte';

/**
 * One change: where it stands, the stage actions the engine allows now (with
 * the reason when it does not), then its artifacts and sessions as tabs.
 */
let { detail, scopeId, onValidate }: { detail: ChangeDetail; scopeId: string; onValidate: (change: string) => void } = $props();

const SESSIONS_TAB = 'sessions';
const LOG_TAB = 'log';

let tab = $state('');
let specPath = $state('');
let shownFor = '';

const covered = $derived(new Set(detail.artifacts.flatMap((artifact) => artifact.paths)));
const extras = $derived(detail.documents.filter((doc) => !covered.has(doc.path)));
const docByPath = $derived(new Map(detail.documents.map((doc) => [doc.path, doc])));

function defaultTab(change: ChangeDetail): string {
  const present = change.artifacts.filter((artifact) => artifact.present);
  if (change.stepIndex >= 1 && present.some((artifact) => artifact.id === 'tasks')) return 'tasks';
  if (!present.length && change.sessions.length) return SESSIONS_TAB;
  return present.find((artifact) => artifact.id === 'proposal')?.id ?? present[0]?.id ?? change.artifacts[0]?.id ?? '';
}

// A different change opens on its most useful tab; a refresh of the same change keeps the tab.
$effect(() => {
  const id = detail.id;
  if (id === shownFor) return;
  shownFor = id;
  tab = defaultTab(detail);
  specPath = detail.deltas[0]?.path ?? '';
});

const current = $derived(detail.artifacts.find((artifact) => artifact.id === tab) ?? null);
const extra = $derived(tab.startsWith('doc:') ? extras.find((doc) => `doc:${doc.path}` === tab) ?? null : null);
const deltaFor = (path: string) => detail.deltas.find((delta) => delta.path === path) ?? null;

function badge(artifact: ArtifactInfo): string | null {
  if (artifact.id === 'tasks' && artifact.total) return `${artifact.done ?? 0}/${artifact.total}`;
  if (artifact.id === 'specs' && artifact.paths.length) return String(artifact.paths.length);
  return null;
}

const specDoc = $derived<OpenSpecDocument | null>(current?.id === 'specs' ? (docByPath.get(specPath) ?? docByPath.get(current.paths[0] ?? '') ?? null) : null);

function openSession(sessionId: string) {
  void store.openSession(scopeId, sessionId);
}

async function toggleTask(line: number, done: boolean) {
  const doc = detail.taskList ? docByPath.get(detail.taskList.path) : null;
  if (!doc) return;
  try {
    await tickTask(scopeId, detail.id, line, done, doc.etag);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
  await openspec.refresh();
}
</script>

<div class="os-change">
  <header class="os-detail-head">
    <div class="os-detail-title">
      <span class="ws-key">{detail.archived ? `Archived ${detail.archivedOn ?? ''}` : 'Change'}</span>
      <h3 title={detail.path}>{detail.title}</h3>
      <code class="os-id">{detail.name}</code>
      {#if detail.review}
        <span class={`hl-chip ${detail.review.passed ? 'ok' : 'warn'}`} title={`CHANGES_APPLIED: ${detail.review.changesApplied ?? '—'}`}>
          <Icon name={detail.review.passed ? 'shield-check' : 'shield-alert'} size={12} />
          review {detail.review.verdict ?? 'pending'}{detail.review.passed ? '' : ' · gate closed'}
        </span>
      {/if}
    </div>
    <span class="os-head-actions">
      {#if !detail.archived}<OrchestratorButton {scopeId} change={detail.name} />{/if}
      <button type="button" class="ws-btn-small" onclick={() => onValidate(detail.id)} title="openspec validate this change">
        <Icon name="list-checks" size={12} />Validate
      </button>
    </span>
  </header>
  <ChangeProgress {scopeId} change={detail.id} {detail} after={checks} />

  {#snippet checks(change: ChangeDetail)}
    {#if !change.archived}<ChangeRepos {scopeId} change={change.name} />{/if}
    <ChecksStrip {scopeId} detail={change} />
    {#if !change.archived}<ChangeReviewsSection {scopeId} change={change.name} />{/if}
    {#if !change.archived}<LocalEnvSection {scopeId} change={change.name} featureEnv={change.actions.find((action) => action.name === 'Feature env') ?? null} />{/if}
  {/snippet}

  <div class="os-arttabs" role="tablist" aria-label="Artifacts">
    {#each detail.artifacts as artifact (artifact.id)}
      <button type="button" role="tab" class="os-arttab" class:missing={!artifact.present} aria-selected={tab === artifact.id}
        title={artifact.present ? artifact.paths.join('\n') : `Not written yet (${artifact.generates})`}
        onclick={() => (tab = artifact.id)}>
        {artifact.id}
        {#if badge(artifact)}<span class="os-arttab-badge">{badge(artifact)}</span>{/if}
      </button>
    {/each}
    {#each extras as doc (doc.path)}
      <button type="button" role="tab" class="os-arttab extra" aria-selected={tab === `doc:${doc.path}`} title={doc.path} onclick={() => (tab = `doc:${doc.path}`)}>
        {doc.name}
      </button>
    {/each}
    <button type="button" role="tab" class="os-arttab os-arttab-sessions" aria-selected={tab === SESSIONS_TAB} onclick={() => (tab = SESSIONS_TAB)}>
      sessions<span class="os-arttab-badge">{detail.sessions.length}</span>
    </button>
    <button type="button" role="tab" class="os-arttab" aria-selected={tab === LOG_TAB} title="Questions, decisions and corrections of this change" onclick={() => (tab = LOG_TAB)}>
      log
    </button>
  </div>

  <div class="os-artbody" role="tabpanel">
    {#if tab === SESSIONS_TAB}
      <ChangeSessions {detail} onOpen={openSession} />
    {:else if tab === LOG_TAB}
      <ChangeLogView {scopeId} {detail} />
    {:else if extra}
      <ArtifactDoc doc={extra} />
    {:else if !current}
      <p class="ws-faint small">Pick an artifact.</p>
    {:else if !current.present}
      <p class="ws-faint small os-missing">Not written yet. The schema expects <code>{current.generates}</code> in this change folder.</p>
    {:else if current.id === 'tasks' && detail.taskList && docByPath.get(detail.taskList.path)}
      <ArtifactDoc doc={docByPath.get(detail.taskList.path)!}>
        <TaskChecklist list={detail.taskList} onToggle={detail.archived ? undefined : toggleTask} />
      </ArtifactDoc>
    {:else if current.id === 'specs'}
      {#if current.paths.length > 1}
        <div class="os-subtabs" role="group" aria-label="Delta specs">
          {#each current.paths as path (path)}
            {@const delta = deltaFor(path)}
            <button type="button" class="ws-btn-small" aria-pressed={specDoc?.path === path} onclick={() => (specPath = path)}>
              {delta?.capability ?? path.split('/').slice(-2).join('/')}
            </button>
          {/each}
        </div>
      {/if}
      {#if specDoc}
        {#if deltaFor(specDoc.path)}
          <ArtifactDoc doc={specDoc}>
            <DeltaDiff {scopeId} change={detail.id} path={specDoc.path} />
          </ArtifactDoc>
        {:else}
          <ArtifactDoc doc={specDoc} />
        {/if}
      {/if}
    {:else}
      {#each current.paths as path (path)}
        {@const doc = docByPath.get(path)}
        {#if doc}<ArtifactDoc {doc} />{/if}
      {/each}
    {/if}
  </div>
</div>
