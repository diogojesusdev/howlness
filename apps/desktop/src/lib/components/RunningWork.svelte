<script lang="ts">
import { untrack } from 'svelte';
import { fmtDuration } from '../format';
import type { WorkRow } from '../runningWork';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import CommandOutput from './CommandOutput.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import SubagentThread from './SubagentThread.svelte';

/**
 * The body of the side panel's Running tab: what the open session has going beside its chat (ADR-0054). Two views, like
 * Session artifacts: the list (a row per background command and sub-agent, with its latest line and a Stop), or one of
 * them opened, live, with a bar to go back. The chat stays where it is.
 */
let { rows, reveal, visible }: {
  rows: WorkRow[];
  /** One to open; a new object each time, so the same one can be asked for again. */
  reveal: { key: string } | null;
  visible: boolean;
} = $props();

let openKey = $state<string | null>(null);
const opened = $derived(rows.find((row) => row.key === openKey) ?? null);
let stopping = $state<Record<string, boolean>>({});

// Another session has its own work.
let sessionFor: string | null = untrack(() => store.sessionId);
$effect(() => {
  const id = store.sessionId;
  if (id === sessionFor) return;
  sessionFor = id;
  openKey = null;
});

let appliedReveal: { key: string } | null = null;
$effect(() => {
  if (!reveal || reveal === appliedReveal) return;
  appliedReveal = reveal;
  openKey = reveal.key;
});

/** Ticks once a second while something runs and the tab is looked at. */
let now = $state(Date.now());
const ticking = $derived(visible && rows.some((row) => row.live));
$effect(() => {
  if (!ticking) return;
  now = Date.now();
  const timer = setInterval(() => (now = Date.now()), 1000);
  return () => clearInterval(timer);
});

function elapsed(row: WorkRow): string {
  const end = row.live ? now : row.endedAt;
  if (!row.startedAt || end === null) return '';
  // Whole seconds: tenths would flicker on a running row.
  return fmtDuration(Math.max(1000, Math.round((end - row.startedAt) / 1000) * 1000)).replace('.0s', 's');
}

async function stop(row: WorkRow): Promise<void> {
  stopping[row.key] = true;
  try {
    if (row.kind === 'command') await store.api.post(`/api/sessions/${store.sessionId}/background/${row.id}/stop`, {});
    else await store.api.post(`/api/sessions/${row.id}/abort`, {});
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    delete stopping[row.key];
  }
}
</script>

{#snippet mark(row: WorkRow)}
  <span class="rw-mark" aria-hidden="true">
    {#if row.live && row.tone !== 'warn'}<Spinner size={12} />{:else}<Icon name={row.kind === 'command' ? 'terminal' : 'git-fork'} size={13} />{/if}
  </span>
{/snippet}
{#snippet facts(row: WorkRow)}
  {#if row.word && row.word !== 'running' && row.word !== 'done'}<span class={`rw-word ${row.tone}`} data-tip={row.agent?.badge.title}>{row.word}</span>{/if}
  <span class="rw-time" data-tip={row.live ? 'Running for' : 'Took'}>{elapsed(row)}</span>
{/snippet}
{#snippet stopButton(row: WorkRow)}
  {#if row.live}
    <!-- The round one: a hollow square in a list reads as a tick box. -->
    <IconButton bare size="sm" icon="circle-stop" label={`Stop ${row.name}`} busy={stopping[row.key]} onclick={() => void stop(row)} />
  {/if}
{/snippet}

{#if opened}
  <div class="rw-bar">
    <IconButton quiet size="sm" icon="arrow-left" label="Back to everything running" onclick={() => (openKey = null)} />
    {@render mark(opened)}
    <span class="rw-name" data-tip={opened.name}>{opened.name}</span>
    {@render facts(opened)}
    {#if opened.agent?.child}
      {@const child = opened.agent.child}
      <Button size="sm" quiet icon="arrow-up-right" title="Open the sub-agent's own session" onclick={() => void store.openSessionFromCard(child.scopeId, child.id)}>Open</Button>
    {/if}
    {@render stopButton(opened)}
  </div>
  {#key opened.key}
    {#if opened.command && store.sessionId}<CommandOutput sessionId={store.sessionId} command={opened.command} {visible} />
    {:else if opened.agent}<SubagentThread agent={opened.agent} {visible} />{/if}
  {/key}
{:else}
  <ul class="rw-list" aria-label="Background commands and sub-agents of this session">
    {#each rows as row (row.key)}
      <li class="rw-row" class:ended={!row.live}>
        <button type="button" class="rw-open" onclick={() => (openKey = row.key)}>
          {@render mark(row)}
          <span class="rw-main">
            <span class="rw-head"><span class="rw-name">{row.name}</span>{@render facts(row)}</span>
            <span class="rw-line" class:code={row.kind === 'command'}>{row.line}</span>
          </span>
        </button>
        {@render stopButton(row)}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .rw-bar { display: flex; align-items: center; gap: 7px; flex: none; min-width: 0; padding: 4px 8px; }
  .rw-list { list-style: none; margin: 0; padding: 6px; display: grid; gap: 2px; align-content: start; flex: 1; min-height: 0; overflow-y: auto; }
  .rw-row { display: flex; align-items: center; gap: 4px; min-width: 0; padding-right: 4px; }
  .rw-row:hover { background: var(--fill); }
  .rw-open { display: flex; align-items: flex-start; gap: 9px; flex: 1; min-width: 0; padding: 7px 6px; text-align: left; cursor: pointer; background: none; border: 0; color: var(--text); font: var(--type-control) var(--sans); }
  .rw-mark { flex: none; display: inline-flex; width: 14px; justify-content: center; margin-top: 2px; color: var(--muted); }
  .rw-bar .rw-mark { margin-top: 0; }
  .rw-main { display: grid; gap: 2px; flex: 1; min-width: 0; }
  .rw-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .rw-name { flex: 1; min-width: 0; font: var(--type-control) var(--sans); font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ended .rw-name { font-weight: 400; color: var(--muted); }
  .rw-word { flex: none; font: var(--type-hint) var(--sans); color: var(--muted); }
  .rw-word.ok { color: var(--ok); }
  .rw-word.warn { color: var(--warn); }
  .rw-word.err { color: var(--error); }
  .rw-time { flex: none; font: var(--type-micro) var(--mono); color: var(--faint); }
  .rw-line { font: var(--type-hint) var(--sans); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rw-line.code { font-family: var(--mono); }
</style>
