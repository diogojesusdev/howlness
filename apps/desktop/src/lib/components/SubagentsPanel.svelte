<script lang="ts">
import { untrack } from 'svelte';
import { workElapsed } from '../runningWork';
import { store } from '../store.svelte';
import type { AgentEntry } from '../subagentsPanel';
import Button from '../ui/Button.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import IconButton from '../ui/IconButton.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';
import SubagentThread from './SubagentThread.svelte';

/**
 * The body of the side panel's Sub-agents tab (ADR-0085): every sub-agent of the open session. Two views, like Running:
 * the list (a row per sub-agent, live first, with its latest line and a Stop), or one of them opened, with a bar to go
 * back, its Stop and the way to its own session. A sub-agent with a session shows its live conversation, a reply box and
 * the cards for what it waits on; an older built-in Copilot call has no session, so it shows what it was asked and what
 * it reported, and nothing to stop or write to. The chat stays where it is.
 */
let { entries, reveal, visible }: {
  entries: AgentEntry[];
  /** One to open; a new object each time, so the same one can be asked for again. */
  reveal: { key: string } | null;
  visible: boolean;
} = $props();

let openKey = $state<string | null>(null);
const opened = $derived(entries.find((entry) => entry.key === openKey) ?? null);
let stopping = $state<Record<string, boolean>>({});

// Another session has its own sub-agents.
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
const ticking = $derived(visible && entries.some((entry) => entry.live));
$effect(() => {
  if (!ticking) return;
  now = Date.now();
  const timer = setInterval(() => (now = Date.now()), 1000);
  return () => clearInterval(timer);
});

async function stop(entry: AgentEntry): Promise<void> {
  if (!entry.row) return;
  stopping[entry.key] = true;
  try {
    await store.api.post(`/api/sessions/${entry.row.info.childId}/abort`, {});
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    delete stopping[entry.key];
  }
}
</script>

{#snippet mark(entry: AgentEntry)}
  <span class="sp-mark" aria-hidden="true">
    {#if entry.live && !entry.needs}<Spinner size={12} />{:else}<Icon name="git-fork" size={13} />{/if}
  </span>
{/snippet}
{#snippet facts(entry: AgentEntry)}
  {#if entry.word && entry.word !== 'running' && entry.word !== 'done'}<span class={`sp-word ${entry.tone}`} data-tip={entry.row?.badge.title}>{entry.word}</span>{/if}
  <span class="sp-time" data-tip={entry.live ? 'Working for' : 'Took'}>{workElapsed({ live: entry.live, startedAt: entry.startedAt, endedAt: entry.endedAt }, now)}</span>
{/snippet}
{#snippet stopButton(entry: AgentEntry)}
  {#if entry.live && entry.row}
    <!-- The round one: a hollow square in a list reads as a tick box. -->
    <IconButton bare size="sm" icon="circle-stop" label={`Stop ${entry.name}`} busy={stopping[entry.key]} onclick={() => void stop(entry)} />
  {/if}
{/snippet}

{#if opened}
  <div class="sp-bar">
    <IconButton quiet size="sm" icon="arrow-left" label="Back to all sub-agents" onclick={() => (openKey = null)} />
    {@render mark(opened)}
    <span class="sp-name" data-tip={opened.name}>{opened.name}</span>
    {@render facts(opened)}
    {#if opened.row?.child}
      {@const child = opened.row.child}
      <Button size="sm" quiet icon="arrow-up-right" title="Open the sub-agent's own session" onclick={() => void store.openSessionFromCard(child.scopeId, child.id)}>Open</Button>
    {/if}
    {@render stopButton(opened)}
  </div>
  {#key opened.key}
    {#if opened.row}<SubagentThread agent={opened.row} {visible} />
    {:else}
      <div class="sp-legacy">
        <p class="sp-note">Copilot ran this one with its own sub-agent tool, so it has no conversation to follow or write to.</p>
        <h4>What it was asked</h4>
        <Markdown text={opened.task} history agentLinks />
        <h4>What it reported</h4>
        {#if opened.report}<Markdown text={opened.report} history agentLinks />
        {:else}<p class="sp-note">{opened.live ? 'It has not reported back yet.' : 'It reported nothing back.'}</p>{/if}
      </div>
    {/if}
  {/key}
{:else}
  <ul class="sp-list" aria-label="Sub-agents of this session">
    {#each entries as entry (entry.key)}
      <li class="sp-row" class:ended={!entry.live}>
        <button type="button" class="sp-open" onclick={() => (openKey = entry.key)}>
          {@render mark(entry)}
          <span class="sp-main">
            <span class="sp-head"><span class="sp-name">{entry.name}</span>{@render facts(entry)}</span>
            <span class="sp-line" class:needs={entry.needs}>{entry.line}</span>
          </span>
        </button>
        {@render stopButton(entry)}
      </li>
    {:else}
      <li><EmptyState line>No sub-agents in this session.</EmptyState></li>
    {/each}
  </ul>
{/if}

<style>
  .sp-bar { display: flex; align-items: center; gap: 7px; flex: none; min-width: 0; padding: 4px 8px; }
  .sp-list { list-style: none; margin: 0; padding: 6px; display: grid; gap: 2px; align-content: start; flex: 1; min-height: 0; overflow-y: auto; }
  .sp-row { display: flex; align-items: center; gap: 4px; min-width: 0; padding-right: 4px; }
  .sp-row:hover { background: var(--fill); }
  .sp-open { display: flex; align-items: flex-start; gap: 9px; flex: 1; min-width: 0; padding: 7px 6px; text-align: left; cursor: pointer; background: none; border: 0; color: var(--text); font: var(--type-control) var(--sans); }
  .sp-mark { flex: none; display: inline-flex; width: 14px; justify-content: center; margin-top: 2px; color: var(--muted); }
  .sp-bar .sp-mark { margin-top: 0; }
  .sp-main { display: grid; gap: 2px; flex: 1; min-width: 0; }
  .sp-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .sp-name { flex: 1; min-width: 0; font: var(--type-control) var(--sans); font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ended .sp-name { font-weight: 400; color: var(--muted); }
  .sp-word { flex: none; font: var(--type-hint) var(--sans); color: var(--muted); }
  .sp-word.ok { color: var(--ok); }
  .sp-word.warn { color: var(--warn); }
  .sp-word.err { color: var(--error); }
  .sp-time { flex: none; font: var(--type-micro) var(--mono); color: var(--faint); }
  .sp-line { font: var(--type-hint) var(--sans); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sp-line.needs { color: var(--warn); }
  .sp-legacy { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
  .sp-legacy > :global(*) { flex: none; min-width: 0; }
  .sp-legacy h4 { margin: 6px 0 0; font: var(--type-hint) var(--sans); font-weight: 600; color: var(--muted); }
  .sp-note { margin: 0; font: var(--type-hint) var(--sans); color: var(--muted); }
</style>
