<script lang="ts">
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import { liveState, openOrchestrator, orchestratorOf, orchestratorWaiting } from './openspec.svelte';

/**
 * The change's orchestrator: open it when it exists (with what it waits for),
 * or start one. `rail` is the compact card at the top of a change's group in
 * the session rail; otherwise it is the panel's button.
 */
let { scopeId, change, rail = false, disabled = false }: { scopeId: string; change: string; rail?: boolean; disabled?: boolean } = $props();

let busy = $state(false);
const orchestrator = $derived(orchestratorOf(scopeId, change));
const runState = $derived(orchestrator ? liveState(orchestrator) : null);
const waiting = $derived(orchestrator ? orchestratorWaiting(orchestrator) : []);
const active = $derived(!!orchestrator && store.sessionId === orchestrator.id);
const waitText = $derived(waiting.length
  ? `waiting for ${waiting.map((session) => `${session.openspec?.stage ?? session.title}${liveState(session) === 'needs' ? ' (needs you)' : ''}`).join(', ')}`
  : runState === 'needs' ? 'needs you' : runState === 'running' ? 'working' : '');

async function open() {
  if (busy) return;
  busy = true;
  try {
    if (orchestrator) await store.openSession(scopeId, orchestrator.id);
    else await openOrchestrator(scopeId, change);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
  }
}
</script>

<button type="button" class={rail ? 'os-orch-card' : 'ws-btn-small os-orch-btn'} class:on={active} class:missing={!orchestrator}
  disabled={busy || (disabled && !orchestrator)}
  title={orchestrator
    ? `Open the orchestrator of ${change}${waitText ? `: ${waitText}` : ''}`
    : `Start an orchestrator for ${change}: one session to talk to about the whole change, which runs its stages for you`}
  aria-label={orchestrator ? `Open the orchestrator of ${change}` : `Start an orchestrator for ${change}`}
  onclick={() => void open()}>
  {#if busy}<Spinner size={10} />{:else}<Icon name="workflow" size={rail ? 11 : 12} />{/if}
  <span class="os-orch-label">{orchestrator ? 'Orchestrator' : 'Start orchestrator'}</span>
  {#if runState}<span class={`ws-status ${runState}`}></span>{/if}
  {#if waitText}<span class="os-orch-wait">{waitText}</span>{/if}
</button>
