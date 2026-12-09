<script lang="ts">
import { untrack } from 'svelte';
import type { ChangeDetail, CheckState, ChecksReport } from '@howlness/protocol';
import { fmtClock } from '../format';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import { fetchChecks, checkNames, onOpenSpecChanged, runChecks, saveCheckPrefs } from './openspec.svelte';

/**
 * The code checks of a change (Code review, Code quality, and any custom check
 * stage): ○ never run, ✓ up to date, ↻ out of date because the code changed
 * after the last run. The ones that never ran or are out of date are ticked;
 * Run starts the ticked ones side by side or one after another, in the order
 * the user saved for this folder. Ported from MAI Workstation's Stepper checks row.
 */
let { scopeId, detail }: { scopeId: string; detail: ChangeDetail } = $props();

/** The code can change without anything under openspec/ moving: look again now and then. */
const POLL_MS = 8000;

let report = $state<ChecksReport | null>(null);
let error = $state<string | null>(null);
let ticked = $state<Record<string, boolean>>({});
let running = $state(false);
/** The change on screen; async results for another one (or after unmounting) are dropped. */
let shown: string | null = null;
/** Loads overlap (poll, events, after Run): only the newest one may land, so an older reading never undoes a newer one. */
let seq = 0;
/** Only the id: a reloaded `detail` of the same change must not reset the strip. */
const changeId = $derived(detail.id);

async function load(change: string): Promise<void> {
  const mine = ++seq;
  try {
    const next = await fetchChecks(scopeId, change);
    if (change !== shown || mine !== seq) return;
    report = next;
    checkNames.set(scopeId, change, next.checks.map((check) => check.name));
    error = null;
  } catch (failure) {
    if (change === shown && mine === seq) error = failure instanceof Error ? failure.message : String(failure);
  }
}

$effect(() => {
  const change = changeId;
  const id = scopeId;
  shown = change;
  report = null;
  void load(change);
  const timer = setInterval(() => { if (!document.hidden) void load(change); }, POLL_MS);
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === change) void load(change); }, 300);
  return () => {
    if (shown === change) shown = null;
    clearInterval(timer);
    stop();
  };
});

const due = (check: CheckState) => check.enabled && !check.running && (check.run.kind === 'never' || check.run.kind === 'stale');

/**
 * What is due is ticked, per check: a check's tick is reset only when its own
 * state changes (it ran, went out of date, started or stopped). A reading that
 * only moved another check keeps the user's ticks: starting Code review must
 * not tick an unticked Code quality again.
 */
let tickedFor: Record<string, string> = {};
let tickedChange = '';
$effect(() => {
  if (!report) return;
  if (report.change !== tickedChange) {
    tickedChange = report.change;
    tickedFor = {};
  }
  let next: Record<string, boolean> | null = null;
  for (const check of report.checks) {
    const state = `${check.run.kind}:${due(check) ? 1 : 0}`;
    if (tickedFor[check.name] === state) continue;
    tickedFor[check.name] = state;
    next ??= { ...untrack(() => ticked) };
    next[check.name] = due(check);
  }
  if (next) ticked = next;
});

const picked = $derived(report ? report.checks.filter((check) => ticked[check.name] && check.enabled && !check.running).map((check) => check.name) : []);
const staleCount = $derived(report?.checks.filter((check) => check.run.kind === 'stale').length ?? 0);
const codeNote = $derived(report?.code.find((place) => place.error)?.error ?? null);

function badge(check: CheckState): { mark: string; cls: string; text: string } {
  if (check.run.kind === 'never') return { mark: '○', cls: 'never', text: 'never run' };
  if (check.run.kind === 'fresh') return { mark: '✓', cls: 'fresh', text: `up to date · ${fmtClock(check.run.at)}` };
  // With several repos, say which one moved.
  const where = (report?.code.length ?? 0) > 1 && check.run.sources.length ? `${check.run.sources.join(', ')} changed · ` : '';
  return { mark: '↻', cls: 'stale', text: `out of date · ${where}${fmtClock(check.run.changedAt)}` };
}

function tooltip(check: CheckState): string {
  const run = check.run;
  const places = report?.code.map((place) => place.name).join(', ') ?? '';
  const head = run.kind === 'never'
    ? 'Never run for this change'
    : run.kind === 'fresh'
      ? `Up to date: nothing changed outside openspec/${places ? ` in ${places}` : ''} since the run at ${new Date(run.at).toLocaleString()}`
      : `Out of date: ${run.sources.length ? `${run.sources.join(', ')} changed` : 'changed'} after the last run at ${new Date(run.at).toLocaleString()} (the code changed ${new Date(run.changedAt).toLocaleString()})`;
  const now = check.running ? `\n${check.name} is ${check.running.state === 'needs' ? 'waiting for you' : 'running'}: click to open it` : '';
  const wait = !check.enabled && !check.running && check.waitText ? `\nCannot start: ${check.waitText}` : '';
  return `${head}${now}${wait}`;
}

function openCheck(check: CheckState) {
  const id = check.running?.sessionId ?? (check.run.kind !== 'never' ? check.run.sessionId : null);
  if (id) void store.openSession(scopeId, id);
}

async function move(name: string, delta: number) {
  if (!report) return;
  const order = [...report.order];
  const from = order.indexOf(name);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return;
  order.splice(to, 0, order.splice(from, 1)[0]!);
  const byName = new Map(report.checks.map((check) => [check.name, check]));
  report = { ...report, order, checks: order.map((item) => byName.get(item)).filter((check): check is CheckState => !!check) };
  try {
    await saveCheckPrefs(scopeId, { checkOrder: order });
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  }
}

async function setSequential(sequential: boolean) {
  if (!report) return;
  report = { ...report, sequential };
  try {
    await saveCheckPrefs(scopeId, { checkSequential: sequential });
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  }
}

async function run() {
  if (!report || !picked.length || running) return;
  const change = detail.id;
  const scope = scopeId;
  running = true;
  try {
    const result = await runChecks(scope, change, picked, report.sequential);
    for (const session of result.started) store.upsertSession(session);
    if (result.refused.length) store.toast('error', result.refused.map((item) => `${item.name}: ${item.reason}`).join('\n'));
    if (result.started[0]) await store.openSession(scope, result.started[0].id);
    await load(change);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    running = false;
  }
}
</script>

{#if report && report.checks.length > 0}
  <section class="os-checks" aria-label="Checks">
    <div class="os-checks-head">
      <span class="os-step-label">Checks</span>
      {#if staleCount > 0}<span class="os-checks-stale" title="Code changed after these checks ran">{staleCount} out of date</span>{/if}
      <span class="grow"></span>
      <div class="os-seg" role="radiogroup" aria-label="How to run the ticked checks">
        <button type="button" role="radio" aria-checked={!report.sequential} class:on={!report.sequential}
          title="Start the ticked checks side by side" onclick={() => void setSequential(false)}>parallel</button>
        <button type="button" role="radio" aria-checked={report.sequential} class:on={report.sequential}
          title="Start each ticked check when the one before it finished, in this order" onclick={() => void setSequential(true)}>in order</button>
      </div>
    </div>
    <ul class="os-check-list">
      {#each report.checks as check, index (check.name)}
        {@const mark = badge(check)}
        <li class="os-check" class:off={!check.enabled && !check.running}>
          <input type="checkbox" aria-label={`Run ${check.name}`} checked={!!ticked[check.name]} disabled={!check.enabled || !!check.running}
            onchange={(event) => (ticked = { ...ticked, [check.name]: event.currentTarget.checked })} />
          <button type="button" class="os-check-name" title={tooltip(check)} onclick={() => openCheck(check)}>
            {#if check.running}
              <span class={`ws-status ${check.running.state}`} aria-label={check.running.state === 'needs' ? 'waiting for you' : 'running'}></span>
            {:else}
              <span class={`os-check-mark ${mark.cls}`} aria-label={mark.text}>{mark.mark}</span>
            {/if}
            {#if check.icon}<span aria-hidden="true">{check.icon}</span>{/if}
            <span>{check.name}</span>
            <span class={`os-check-state ${mark.cls}`}>{check.running ? (check.running.state === 'needs' ? 'waiting for you' : 'running') : mark.text}</span>
          </button>
          {#if report.queued.includes(check.name)}<span class="os-check-next" title="Starts when the check before it finishes">next</span>{/if}
          {#if report.sequential && report.checks.length > 1}
            <span class="os-check-move">
              <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label={`Move ${check.name} up`} title="Run earlier" disabled={index === 0} onclick={() => void move(check.name, -1)}>
                <Icon name="chevron-up" size={10} />
              </button>
              <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label={`Move ${check.name} down`} title="Run later" disabled={index === report.checks.length - 1} onclick={() => void move(check.name, 1)}>
                <Icon name="chevron-down" size={10} />
              </button>
            </span>
          {/if}
        </li>
      {/each}
    </ul>
    <div class="os-checks-foot">
      <button type="button" class="ws-btn-small os-checks-run" disabled={!picked.length || running} onclick={() => void run()}
        title={picked.length ? `Start ${picked.join(', ')}${report.sequential && picked.length > 1 ? ', one after another' : ''}` : 'Tick the checks to run'}>
        {#if running}<Spinner size={10} />{:else}<Icon name="play" size={11} />{/if}
        Run {picked.length || ''} check{picked.length === 1 ? '' : 's'}
      </button>
      {#if codeNote}<span class="ws-faint small" title={codeNote}>{codeNote}</span>{/if}
    </div>
  </section>
{:else if error}
  <div class="os-banner err small" role="alert">Checks: {error}</div>
{/if}
