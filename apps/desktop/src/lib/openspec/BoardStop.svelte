<script lang="ts">
/**
 * All changes: stops running sessions without opening them. In a row it stops that change's at once (what they wrote
 * stays, and the row is ready to start again); in the Working group's header (`bulk`) it stops them all, once the
 * user confirmed how many, because that is a lot of work to end with one press.
 */
import { store } from '../store.svelte';
import { api } from '../api';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import { confirmAction } from '../ui/confirm.svelte';
import { sessionLabel, type BoardRow } from './board';
import { stopQuestion, stopSessions, stoppable } from './boardStop';

let { rows, bulk = false }: { rows: BoardRow[]; bulk?: boolean } = $props();

let busy = $state(false);
const sessions = $derived(rows.flatMap(stoppable));

async function stop(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const failed = await stopSessions(sessions, (id) => api.post(`/api/sessions/${encodeURIComponent(id)}/abort`, {}));
    if (failed.length) store.toast('error', `Could not stop ${failed.length} session${failed.length === 1 ? '' : 's'}: ${[...new Set(failed)].join('; ')}`);
  } finally {
    busy = false;
  }
}

async function stopAll(): Promise<void> {
  if (await confirmAction({
    title: stopQuestion(rows), body: 'They end where they are. What they already wrote stays, and each change can be started again.',
    action: 'Stop all', icon: 'circle-stop', tone: 'danger',
  })) await stop();
}
</script>

{#if sessions.length}
  {#if bulk}
    <span class="bulk"><Button size="sm" quiet action="stop" icon="circle-stop" {busy} title="Stop every running session of these changes. What they already wrote stays." onclick={() => void stopAll()}>Stop all</Button></span>
  {:else}
    <IconButton bare size="sm" action="stop" icon="circle-stop" label={`Stop ${sessions.map(sessionLabel).join(', ')} of ${rows[0]!.name}. What it already wrote stays.`} {busy} onclick={() => void stop()} />
  {/if}
{/if}

<style>
  /* At the end of the group's header line. */
  .bulk { display: inline-flex; margin-left: auto; }
</style>
