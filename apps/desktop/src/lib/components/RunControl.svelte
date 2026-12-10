<script lang="ts">
import type { RunState } from '@howlness/protocol';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let {
  run,
  onRun,
  onStop,
  onOpen,
}: {
  run: RunState | null;
  onRun: () => void | Promise<void>;
  onStop: () => void | Promise<void>;
  onOpen: (sessionId: string) => void;
} = $props();

let busy = $state(false);
let starting = $state(false);

async function stop() {
  busy = true;
  try {
    await onStop();
  } finally {
    // Stopping ends the run, even while the start request is still waiting on the agent.
    starting = false;
    busy = false;
  }
}

async function start() {
  // The agent has to work out how to run the project: that is never instant.
  starting = true;
  try {
    await onRun();
  } finally {
    starting = false;
  }
}

const phase = $derived(run?.state ?? 'stopped');

// The run ended on its own (its session was stopped or finished): the loader must not outlive it.
let lastPhase = 'stopped';
$effect(() => {
  if ((lastPhase === 'starting' || lastPhase === 'running') && (phase === 'exited' || phase === 'stopped')) starting = false;
  lastPhase = phase;
});
</script>

<span class="hz-run" aria-live="polite">
  {#if phase === 'starting' || starting}
    <button type="button" class="hz-run-state starting" disabled={!run?.sessionId} onclick={() => run?.sessionId && onOpen(run.sessionId)} title="The agent is setting the project up">
      <Spinner size={10} /> Starting…
    </button>
  {:else if phase === 'running'}
    <span class="hz-run-state running" title="The project is running"><span class="hz-run-dot"></span>Running</span>
    {#if run?.url}<a class="hz-run-url" href={run.url} target="_blank" rel="noreferrer">{run.url.replace(/^https?:\/\//i, '')} <Icon name="arrow-up-right" size={11} /></a>{/if}
    {#if run?.sessionId}
      <button type="button" class="ws-btn-tiny" onclick={() => onOpen(run.sessionId!)}>
        <Icon name="message-square" size={12} />Chat
      </button>
    {/if}
  {:else if phase === 'exited'}
    <button type="button" class="hz-run-state exited" disabled={!run?.sessionId} onclick={() => run?.sessionId && onOpen(run.sessionId)} title="The project stopped on its own">
      <Icon name="circle-alert" size={12} />Exited
    </button>
  {/if}

  {#if phase === 'starting' || phase === 'running' || starting}
    <button type="button" class="ws-btn-small hz-stop" class:is-busy={busy} disabled={busy} onclick={stop} title="Stop the project and remove its temporary session">
      {#if busy}<Spinner size={11} />{:else}<Icon name="square" size={12} />{/if}
      Stop
    </button>
  {:else}
    <button type="button" class="ws-btn-small hz-play" class:is-busy={starting} disabled={starting} onclick={start} title="The agent works out how to run this project and starts it">
      {#if starting}<Spinner size={11} />{:else}<Icon name="play" size={12} />{/if}
      Run
    </button>
  {/if}
  {#if phase === 'exited' && run?.sessionId}
    <button type="button" class="ws-btn-tiny ws-btn-icon" title="Remove the temporary session" aria-label="Remove the temporary session" disabled={busy} onclick={stop}>
      {#if busy}<Spinner size={11} />{:else}<Icon name="x" size={13} />{/if}
    </button>
  {/if}
</span>
