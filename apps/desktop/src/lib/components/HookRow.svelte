<script lang="ts">
/**
 * What the agentic hooks did at one moment of a turn, as one quiet line in the log, drawn like a chapter or a talk
 * between sessions (ADR-0068): the middle column, a 16px mark, one line that names each hook and what it did. A hook that
 * stopped the agent opens by itself, since the user may want it switched off; every other one opens on a click.
 */
import { hookRunMode, hookTrigger, type HookRunSummary, type TimelineItem } from '@howlness/protocol';
import { fmtDuration } from '../format';
import { outcomeTone, outcomeVerb } from '../hooks';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import HookRunDialog from './HookRunDialog.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import { hookSessionLink } from '../railSessions';
import { chatStore } from '../store.svelte';
const store = chatStore();

let { item, nested = false }: { item: Extract<TimelineItem, { kind: 'hook' }>; nested?: boolean } = $props();
let folded = $state<boolean | null>(null);
let dialog = $state<string | null>(null);

const label = $derived(hookTrigger(item.trigger)?.label ?? item.trigger);
const live = $derived(item.runs.some((run) => run.state === 'running'));
/** A hook refused something for real (a dry run only reports): the agent's step did not happen. */
const denied = $derived(item.runs.some((run) => run.state !== 'running' && run.outcome === 'denied' && !run.dry));
const open = $derived(folded === null ? denied : !folded);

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
const timeTip = $derived(item.waited === undefined ? 'How long the hooks took' : item.waited ? 'The session waited this long for its hooks' : 'Ran next to the session; it did not wait');
const toneOf = (run: HookRunSummary): string => (run.state === 'running' ? 'none' : outcomeTone(run.outcome) ?? 'none');
const refused = (run: HookRunSummary): boolean => run.state !== 'running' && run.outcome === 'denied' && !run.dry;
/** Hooks that refused something for real: where to switch each off if the user wants it done anyway. */
const refusers = $derived(item.runs.filter((run, index, all) => refused(run) && all.findIndex((other) => other.hookId === run.hookId) === index));
const how = (run: HookRunSummary): string => [
  run.runAs ? hookRunMode(run.runAs)?.label : '',
  run.waited === false ? 'ran in the background' : run.waited ? 'the session waited' : '',
  run.dry ? 'dry run: it only reports' : '',
].filter(Boolean).join(' · ');
</script>

<section class="hk" class:nested class:denied role="group" aria-label={`Agentic hooks · ${label}`}>
  <div class="hk-main">
    <span class="hk-mark">{#if live}<Spinner size={12} />{:else}<Icon name={denied ? 'triangle-alert' : 'zap'} size={14} />{/if}</span>
    <div class="hk-body">
      <button type="button" class="hk-head" aria-expanded={open} aria-label={open ? 'Fold the hook details' : 'Show what the hooks did'} onclick={() => (folded = open)}>
        <span class="hk-line">
          <span class="hk-tag">Agentic hook</span>
          {#each item.runs as run, index (run.runId)}
            {index ? ', ' : ' · '}<span class="hk-name">{run.name}</span>
            <span class={`hk-verb tone-${toneOf(run)}`}>{run.state === 'running' ? 'is running…' : outcomeVerb(run.outcome, run.detail)}</span>
          {/each}
          <span class="hk-when">· {label}</span>
        </span>
        <span class="hk-meta" data-tip={timeTip}>{fmtDuration(totalMs)}</span>
        <span class="hk-chev"><Icon name={open ? 'chevron-down' : 'chevron-right'} size={13} /></span>
      </button>
      {#if open}
        <div class="hk-full">
          {#each item.runs as run (run.runId)}
            {@const running = run.state === 'running'}
            {@const link = hookSessionLink(run.childSessionId, store.app?.sessions ?? [])}
            <div class="hk-run">
              <div class="hk-run-top">
                <span class="hk-run-who"><span class="hk-name">{run.name}</span> <span class={`hk-verb tone-${toneOf(run)}`}>{running ? 'is running…' : outcomeVerb(run.outcome, run.detail)}</span></span>
                <span class="hk-run-time">{fmtDuration(runMs(run))}</span>
              </div>
              {#if how(run)}<div class="hk-run-how">{how(run)}</div>{/if}
              {#if !running && run.detail && run.outcome !== 'nothing'}<div class="hk-run-detail">{run.detail}</div>{/if}
              <div class="hk-run-acts">
                <Button size="sm" action="view" disabled={running} onclick={() => (dialog = run.runId)}>View run</Button>
                <!-- The hook's own session has no row in the rail: this is the way to it. -->
                <IconButton bare icon="arrow-up-right" label={'reason' in link ? `Open hook session (unavailable: ${link.reason})` : 'Open hook session'}
                  disabled={running || 'reason' in link} onclick={() => { if ('session' in link) void store.openSession(link.session.scopeId, link.session.id); }} />
              </div>
            </div>
          {/each}
          {#each refusers as run (run.hookId)}
            <div class="hk-off" role="note">
              <span>“{run.name}” stopped this. To let it through, switch the hook off:</span>
              <span class="hk-off-acts">
                <Button size="sm" icon="settings" title="Settings → Agentic hooks: switch it off for every workspace"
                  onclick={() => store.openSettings('app', 'hooks', run.hookId)}>Everywhere</Button>
                <Button size="sm" icon="settings" title="Workspace settings → Hooks: switch it off here only"
                  onclick={() => store.openSettings('workspace', 'hooks', run.hookId)}>In this workspace</Button>
              </span>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</section>
{#if dialog}<HookRunDialog runId={dialog} onClose={() => (dialog = null)} />{/if}

<style>
  /* The same middle column as a chapter, so the log keeps one left edge; inside a chapter or a lane it is a plain block. */
  .hk { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, var(--prose-measure)) minmax(0, 1fr); margin-top: 8px; }
  .hk.nested, :global(.hl-chapter-steps) .hk { display: block; margin-top: 2px; }
  .hk-main { grid-column: 2; display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 0 10px; min-width: 0; color: var(--muted); font: var(--type-control)/1.45 var(--sans); }
  .hk-mark { display: grid; place-items: center; height: 22px; }
  .hk.denied .hk-mark { color: var(--error); }
  .hk-body { min-width: 0; }
  .hk-head { display: grid; grid-template-columns: minmax(0, 1fr) auto 16px; gap: 0 8px; align-items: center; width: 100%; min-height: 22px; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .hk-head:hover { color: var(--text); }
  .hk-head:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
  .hk-line { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hk-tag { color: var(--muted); }
  .hk-name { color: var(--text); font-weight: 600; }
  .hk-when { color: var(--faint); }
  .hk-meta { color: var(--faint); font: var(--type-hint) var(--sans); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .hk-chev { display: grid; place-items: center; }
  .tone-err { color: var(--error); font-weight: 600; }
  .tone-warn { color: var(--warn); }
  .tone-ok { color: var(--ok); }
  .tone-info { color: var(--info); }
  .hk-full { display: grid; gap: 10px; margin: 6px 0 4px 0; padding: 8px 12px; background: var(--surface-sunken); color: var(--text); overflow-wrap: anywhere; }
  .hk.denied .hk-full { border-left: 2px solid var(--error); }
  .hk-run { display: grid; gap: 2px; min-width: 0; }
  .hk-run-top { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
  .hk-run-time { flex: none; color: var(--faint); font: var(--type-hint) var(--sans); font-variant-numeric: tabular-nums; }
  .hk-run-how { color: var(--muted); font: var(--type-hint) var(--sans); }
  .hk-run-detail { white-space: pre-wrap; }
  .hk-run-acts { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
  .hk-off { display: grid; gap: 6px; color: var(--muted); font: var(--type-hint) var(--sans); }
  .hk-off-acts { display: flex; flex-wrap: wrap; gap: 6px; }
</style>
