<script lang="ts">
import type { BackgroundCommand } from '@howlness/protocol';
import { onDestroy } from 'svelte';
import { store } from '../store.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';

/**
 * What a background command printed, live: the side panel's detail of a command. The engine says when there is more
 * (`outputChars` grows, at most once a second) and the end of the output is read again.
 */
let { sessionId, command, visible }: { sessionId: string; command: BackgroundCommand; visible: boolean } = $props();

let output = $state<string | null>(null);
let failed = $state(false);
let box = $state<HTMLElement | null>(null);
/** Follows the newest line until the reader scrolls up. */
let follow = $state(true);
let gone = false;
onDestroy(() => (gone = true));

const commandId = $derived(command.id);
const version = $derived(`${command.outputChars}:${command.state}`);
let shown = '';
$effect(() => {
  const id = commandId;
  const wanted = `${id}:${version}`;
  if (!visible || shown === wanted) return;
  shown = wanted;
  void store.api.get<{ output: string }>(`/api/sessions/${sessionId}/background/${id}`).then((data) => {
    if (gone || commandId !== id) return;
    output = data.output;
    failed = false;
  }).catch(() => {
    if (gone || commandId !== id) return;
    failed = output === null;
  });
});

$effect(() => {
  void output;
  if (box && follow) box.scrollTop = box.scrollHeight;
});
</script>

<div class="co-command" data-tip={command.command}>{command.command}</div>
<!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrolling region has to be reachable by keyboard) -->
<div class="co-output" role="log" aria-label={`Output of ${command.name}`} tabindex="0" bind:this={box}
  onscroll={() => { if (box) follow = box.scrollHeight - box.scrollTop - box.clientHeight < 24; }}>
  {#if output}<pre>{output}</pre>
  {:else if failed}<EmptyState line>Its output could not be read.</EmptyState>
  {:else if output === null}<Loading what="the output" />
  {:else}<EmptyState line>{command.state === 'running' ? 'Nothing printed yet.' : 'It printed nothing.'}</EmptyState>{/if}
</div>

<style>
  .co-command { flex: none; padding: 6px 10px; font: var(--type-hint) var(--mono); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .co-output { flex: 1; min-height: 0; overflow: auto; padding: 4px 10px 10px; }
  .co-output pre { margin: 0; font: var(--type-hint) var(--mono); line-height: 1.5; color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
