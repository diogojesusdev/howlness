<script lang="ts">
import IconButton from '../ui/IconButton.svelte';
import Button from '../ui/Button.svelte';
import type { RunState } from '@howlness/protocol';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * The Run state of the workspace header. Run opens the run dialog (the
 * runbook, the services env.json describes and their logs), which is where the
 * project actually starts; the header keeps only the state, the URL and Stop.
 */
let {
  run,
  onDialog,
  onStop,
  onOpen,
}: {
  run: RunState | null;
  onDialog: () => void;
  onStop: () => void | Promise<void>;
  onOpen: (sessionId: string) => void;
} = $props();

let busy = $state(false);

async function stop() {
  busy = true;
  try {
    await onStop();
  } finally {
    busy = false;
  }
}

const phase = $derived(run?.state ?? 'stopped');
</script>

<span class="hz-run" aria-live="polite">
  {#if phase === 'starting'}
    <button type="button" class="hz-run-state starting" disabled={!run?.sessionId} onclick={() => run?.sessionId && onOpen(run.sessionId)} title="The project is starting, or the agent is working out how to run it">
      <Spinner size={10} /> Starting…
    </button>
  {:else if phase === 'running'}
    <span class="hz-run-state running" title="The project is running"><span class="hz-run-dot"></span>Running</span>
    {#if run?.url}<a class="hz-run-url" href={run.url} target="_blank" rel="noreferrer">{run.url.replace(/^https?:\/\//i, '')} <Icon name="external-link" size={11} /></a>{/if}
    {#if run?.sessionId}
      <Button size="sm" quiet onclick={() => onOpen(run.sessionId!)}>
        <Icon name="message-square" size={12} />Chat
      </Button>
    {/if}
  {:else if phase === 'exited'}
    <button type="button" class="hz-run-state exited" disabled={!run?.sessionId} onclick={() => run?.sessionId && onOpen(run.sessionId)} title="The run stopped on its own">
      <Icon name="circle-alert" size={12} />Exited
    </button>
  {/if}

  {#if phase === 'starting' || phase === 'running'}
    <IconButton quiet size="sm" icon="file-text" label="Runbook, services and logs" onclick={onDialog} />
    <Button size="sm" quiet class={`hz-stop ${busy ? 'is-busy' : ''}`} disabled={busy} onclick={stop} title="Stop the services env.json describes and remove the temporary session">
      {#if busy}<Spinner size={11} />{:else}<Icon name="square" size={12} />{/if}
      Stop
    </Button>
  {:else if phase === 'exited'}
    <IconButton quiet size="sm" icon="file-text" label="Runbook, services and logs" onclick={onDialog} />
    <IconButton quiet icon="x" label="Remove the temporary session" disabled={busy} onclick={stop} busy={busy} />
  {:else}
    {#if run?.sessionId}
      <IconButton quiet size="sm" action="open-session" label="Open the session that worked the project out" onclick={() => onOpen(run.sessionId!)} />
    {/if}
    <Button size="sm" quiet class="hz-play" onclick={onDialog} title="The runbook, the services and how it runs. The project starts from there">
      <Icon name="file-text" size={12} />Runbook
    </Button>
  {/if}
</span>
