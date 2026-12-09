<script lang="ts">
import type { Scope, SessionSummary } from '@howlness/protocol';
import { fmtTime, fmtUsd } from '../format';
import { launchedSessions, launchedState, waitingFor } from '../orchestration';
import type { RailGroup } from '../railGroups';
import { store } from '../store.svelte';
import Spinner from '../components/Spinner.svelte';
import { liveState, openOrchestrator, orchestratorOf } from './openspec.svelte';
import { cardLine } from './sessionList';
import { stageClass, stageIcon } from './stageStyle';

/**
 * The lead of a change's group in the session rail, as MAI Workstation's
 * orchestrator card: the one place to ask where the whole change stands or to
 * have its stages run, with what it does now, and right under it the sessions
 * it launched ("Launched by the orchestrator"). It is not a stage session, so
 * it has no stage tag. Without one, the card offers to start it.
 */
let { scope, group }: { scope: Scope; group: RailGroup } = $props();

let busy = $state(false);
const everySession = $derived(store.app?.sessions ?? []);
const orchestrator = $derived(orchestratorOf(scope.id, group.key));
const runState = $derived(orchestrator ? liveState(orchestrator) : null);
const active = $derived(!!orchestrator && store.sessionId === orchestrator.id);
const driving = $derived(orchestrator ? waitingFor(orchestrator, everySession) : []);
const dot = $derived(runState ?? (driving.length > 0 ? 'running' : ''));
const line = $derived(orchestrator ? cardLine(orchestrator, everySession) : { text: '', tone: '' as const });
const launched = $derived(orchestrator ? launchedSessions(orchestrator, everySession) : []);
const disabled = $derived(group.hint === 'not active' && !orchestrator);

async function open() {
  if (busy || disabled) return;
  busy = true;
  try {
    if (orchestrator) await store.openSession(scope.id, orchestrator.id);
    else await openOrchestrator(scope.id, group.key);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
  }
}

const openLaunched = (session: SessionSummary) => void store.openSession(session.scopeId, session.id);
const dotOf = (session: SessionSummary) => {
  const state = launchedState(session);
  return state === 'error' ? 'failed' : state === 'idle' ? '' : state;
};
</script>

<div class="ws-card ws-orchestrator os-orch-card" class:selected={active} class:needs={runState === 'needs'} class:missing={!orchestrator} class:disabled
  role="button" tabindex="0" aria-disabled={disabled}
  aria-label={orchestrator ? `Open the orchestrator of ${group.key}` : `Start an orchestrator for ${group.key}`}
  title={orchestrator
    ? 'Knows the state of every session, the specs, the repos and the pull requests of this change'
    : `Start an orchestrator for ${group.key}: ask about the whole change, or have it run its stages`}
  onclick={() => void open()}
  onkeydown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void open(); } }}>
  <span class="hz-sess-mark">{#if busy}<Spinner size={10} />{:else}<span class={`ws-status ${dot}`}></span>{/if}</span>
  <div class="ws-card-body">
    <div class="ws-card-head">
      <div class="ws-card-meta">
        <span class="ws-stage-tag ws-orch-tag"><span class="os-tag-ico" aria-hidden="true">◎</span>Orchestrator</span>
        {#if orchestrator && orchestrator.costUsd > 0}<span class="ws-credits" title="What this conversation has cost so far">{fmtUsd(orchestrator.costUsd)}</span>{/if}
      </div>
      <span class="ws-card-title">{orchestrator ? 'Whole change' : 'Not started · click to start'}</span>
    </div>
    {#if orchestrator}<div class={`ws-card-sub ${line.tone}`}>{line.text}</div>{/if}
  </div>
  {#if orchestrator}
    <div class="ws-card-right"><span class="ws-card-time">{fmtTime(orchestrator.state === 'running' ? orchestrator.updatedAt : orchestrator.lastTurnEndedAt ?? orchestrator.updatedAt)}</span></div>
  {/if}
</div>

{#if launched.length > 0}
  <div class="ws-launched" role="group" aria-label="Sessions launched by the orchestrator">
    <div class="ws-launched-head"><span>↳ Launched by the orchestrator</span><span class="ws-launched-count">{launched.length}</span></div>
    {#each launched as session (session.id)}
      {@const stage = session.openspec?.stage ?? null}
      {@const state = launchedState(session)}
      <div class="ws-launched-row" class:selected={store.sessionId === session.id} class:needs={state === 'needs'}
        title={[session.title, cardLine(session, everySession).text].join('\n')}
        role="button" tabindex="0" aria-current={store.sessionId === session.id ? 'true' : undefined}
        onclick={() => openLaunched(session)}
        onkeydown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openLaunched(session); } }}>
        <span class={`ws-status ${dotOf(session)}`} title={state}></span>
        {#if stage}
          <span class={`ws-stage-tag ${stageClass(stage)}`}>{#if stageIcon(stage)}<span class="os-tag-ico" aria-hidden="true">{stageIcon(stage)}</span>{/if}{stage}</span>
        {/if}
        <span class="ws-launched-title">{stage ? '' : session.title}</span>
        <span class="ws-card-time">{fmtTime(session.state === 'running' ? session.updatedAt : session.lastTurnEndedAt ?? session.updatedAt)}</span>
      </div>
    {/each}
  </div>
{/if}

<style>
  .os-tag-ico { margin-right: 3px; }
  .hz-sess-mark { flex: none; display: flex; align-items: center; justify-content: center; width: 8px; height: 17px; }
  .os-orch-card { width: 100%; min-width: 0; margin: 1px 0 2px; padding: 5px 6px 5px 8px; gap: 6px; }
  .os-orch-card.missing { background: #191614; border-style: dashed; border-color: var(--border-strong); }
  .os-orch-card.missing .ws-card-title { color: var(--muted); font-weight: 500; }
  .os-orch-card.disabled { opacity: .5; cursor: not-allowed; }
</style>
