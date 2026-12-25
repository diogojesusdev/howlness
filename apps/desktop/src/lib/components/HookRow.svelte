<script lang="ts">
import { hookRunMode, hookTrigger, type HookRunSummary, type TimelineItem } from '@howlness/protocol';
import { fmtDuration } from '../format';
import { outcomeLabel, outcomeTone } from '../hooks';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import HookRunDialog from './HookRunDialog.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import { hookSessionLink } from '../railSessions';
import { chatStore } from '../store.svelte';
const store = chatStore();

let { item }: { item: Extract<TimelineItem, { kind: 'hook' }> } = $props();
let open = $state<string | null>(null);

const label = $derived(hookTrigger(item.trigger)?.label ?? item.trigger);
const live = $derived(item.runs.some((run) => run.state === 'running'));
/** A hook refused something for real (a dry run only reports): the row says so loudly, since the agent's step did not happen. */
const denied = $derived(item.runs.some((run) => run.state !== 'running' && run.outcome === 'denied' && !run.dry));

/** Ticks while a hook runs so its elapsed time counts up live, as a tool call's does. */
let now = $state(Date.now());
$effect(() => {
  if (!live) return;
  now = Date.now();
  const timer = setInterval(() => (now = Date.now()), 250);
  return () => clearInterval(timer);
});

const since = (iso: string | undefined): number => {
  const start = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(start) ? Math.max(0, now - start) : 0;
};
/** A run's time: counting while it runs, its duration once done. */
const runMs = (run: HookRunSummary): number => (run.state === 'running' ? since(run.startedAt ?? run.at) : run.durationMs);
/** The whole row's time: from the first start to the last end (live while any still runs). */
const totalMs = $derived.by(() => {
  const start = item.startedAt ? Date.parse(item.startedAt) : NaN;
  const end = item.endedAt ? Date.parse(item.endedAt) : NaN;
  if (Number.isFinite(start) && Number.isFinite(end)) return Math.max(0, end - start);
  if (live) return since(item.startedAt ?? item.at);
  return Math.max(0, ...item.runs.map((run) => run.durationMs));
});
const runTitle = (run: HookRunSummary): string => [
  `${run.name}: ${run.state === 'running' ? 'running' : outcomeLabel(run.outcome)}${run.detail ? ` — ${run.detail}` : ''}`,
  [run.runAs ? hookRunMode(run.runAs)?.label : '', run.waited === false ? 'ran in the background' : run.waited ? 'the session waited' : ''].filter(Boolean).join(' · '),
  'Open this run',
].filter(Boolean).join('\n');
/** Hooks that refused something for real (a dry run only reports): where to switch each off if the user wants it done anyway. */
const refusers = $derived(item.runs.filter((run, index, all) => run.state !== 'running' && run.outcome === 'denied' && !run.dry
  && all.findIndex((other) => other.hookId === run.hookId) === index));
</script>

<!-- One quiet line per trigger that ran hooks: the trigger, then each hook by name and what it did; a click opens the run. -->
<div class="hk-row" class:denied role="group" aria-label={`Agentic hooks · ${label}`}>
  {#if denied}<Icon name="triangle-alert" size={13} />{/if}
  <span class="hk-row-tag">Agentic Hook</span>
  <span class="hk-row-trigger">{label}</span>
  {#each item.runs as run (run.runId)}
    {@const running = run.state === 'running'}
    <button type="button" class={`hk-run tone-${running ? 'none' : outcomeTone(run.outcome) ?? 'none'}`} class:running title={runTitle(run)}
      disabled={running} onclick={() => (open = run.runId)}>
      {#if running}<Spinner size={9} />{/if}
      <span class="hk-run-name">{run.name}</span>
      <span class="hk-run-outcome">{running ? 'running…' : outcomeLabel(run.outcome)}</span>
      {#if !running && run.detail && run.outcome !== 'nothing'}<span class="hk-run-detail">{run.detail}</span>{/if}
      <span class="hk-run-time">{fmtDuration(runMs(run))}</span>
    </button>
    {@const link = hookSessionLink(run.childSessionId, store.app?.sessions ?? [])}
    <!-- The hook's own session has no row in the rail: this is the way to it. -->
    <span class="hk-open" title={'reason' in link ? link.reason : `Open the hook session of ${run.name}`}>
      <IconButton bare icon="arrow-up-right" label={'reason' in link ? `Open hook session (unavailable: ${link.reason})` : 'Open hook session'}
        disabled={running || 'reason' in link} onclick={() => { if ('session' in link) void store.openSession(link.session.scopeId, link.session.id); }} />
    </span>
  {/each}
  {#if item.runs.length > 1 || item.waited !== undefined}
    <span class="hk-row-total" title={item.waited ? 'The session waited this long for its hooks' : 'Ran next to the session; it did not wait'}>
      {live ? '' : item.waited ? 'held ' : 'background · '}{fmtDuration(totalMs)}
    </span>
  {/if}
</div>
{#each refusers as run (run.hookId)}
  <div class="hk-off" role="note">
    <span>“{run.name}” stopped this. To let it through, switch the hook off:</span>
    <Button size="sm" icon="settings" title="Settings → Agentic hooks: switch it off for every workspace"
      onclick={() => store.openSettings('app', 'hooks', run.hookId)}>Everywhere</Button>
    <Button size="sm" icon="settings" title="Workspace settings → Hooks: switch it off here only"
      onclick={() => store.openSettings('workspace', 'hooks', run.hookId)}>In this workspace</Button>
  </div>
{/each}
{#if open}<HookRunDialog runId={open} onClose={() => (open = null)} />{/if}

<style>
  /* One tight line, drawn like the other quiet rows around it (a setting changed, a step group's head): no box, no
     vertical padding, so a turn that fires a hook per tool call does not double the height of its thread. */
  .hk-row { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; min-width: 0; margin-left: 14px; font-size: var(--type-hint); line-height: 15px; color: var(--faint); }
  /* The same small tag a tool call carries for an MCP server (`MCP`), so a hook row reads as its own kind of line. */
  .hk-row-tag { flex: none; font-size: var(--type-micro); font-weight: 600; padding: 0 4px; border-radius: 3px; background: var(--ws-bg-3, rgba(127, 127, 127, 0.18)); color: var(--muted); }
  .hk-row-trigger { flex: none; }
  .hk-run { all: unset; cursor: pointer; display: inline-flex; align-items: baseline; gap: 4px; min-width: 0; max-width: 100%; padding: 0 3px; border-radius: 3px; color: var(--muted); }
  .hk-run:hover { background: color-mix(in srgb, var(--text-bright) 6%, transparent); color: var(--text); }
  .hk-run:focus-visible { outline: 1px solid var(--primary); }
  .hk-open { flex: none; display: inline-flex; align-items: center; margin-left: -3px; }
  .hk-open :global(button) { width: 16px; height: 16px; padding: 0; }
  .hk-run-name { color: var(--text); font-weight: 600; white-space: nowrap; }
  .hk-run-outcome { white-space: nowrap; }
  .hk-run.running { cursor: progress; }
  .hk-run-time, .hk-row-total { font: var(--type-micro) var(--mono); font-variant-numeric: tabular-nums; color: var(--faint); white-space: nowrap; }
  .hk-run-detail { min-width: 0; max-width: 46ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tone-err .hk-run-outcome { color: var(--danger, #e06c6c); }
  /* A refusal is the one hook outcome that stops the agent, so it is drawn as a red band with a red chip, and flashes once
     when it appears, like an unread answer does in the rail. */
  .hk-row.denied { padding: 4px 8px; margin: 2px 0 2px 14px; border-left: 3px solid var(--error); background: color-mix(in srgb, var(--error) 16%, transparent); color: var(--text); font-size: var(--type-hint); line-height: 17px; animation: hk-denied-in 1.6s ease-out 1; }
  .hk-row.denied > :global(.hl-ico) { color: var(--error); }
  .hk-row.denied .hk-run.tone-err { align-items: center; max-width: 100%; }
  .hk-row.denied .hk-run.tone-err .hk-run-outcome { padding: 0 6px; background: var(--error); color: #fff6ee; font: 700 var(--type-micro)/16px var(--sans); }
  .hk-row.denied .hk-run.tone-err .hk-run-detail { max-width: none; white-space: normal; color: var(--text); }
  @keyframes hk-denied-in {
    0% { background: color-mix(in srgb, var(--error) 55%, transparent); box-shadow: 0 0 12px color-mix(in srgb, var(--error) 60%, transparent); }
    100% { background: color-mix(in srgb, var(--error) 16%, transparent); box-shadow: none; }
  }
  @media (prefers-reduced-motion: reduce) { .hk-row.denied { animation: none; } }
  .tone-warn .hk-run-outcome { color: var(--warn); }
  .tone-ok .hk-run-outcome { color: var(--ok); }
  .tone-info .hk-run-outcome { color: var(--info); }
  .hk-off { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 2px 0 4px 31px; font-size: var(--type-hint); color: var(--muted); }
</style>
