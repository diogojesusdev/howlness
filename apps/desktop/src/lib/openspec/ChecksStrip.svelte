<script lang="ts">
import { untrack } from 'svelte';
import { keepFresh } from './refresh.svelte';
import type { IconName } from '../icons';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import Chip from '../ui/Chip.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import { STATUS_LABEL, type ChangeDetail, type CheckState, type ChecksReport } from '@howlness/protocol';
import { store } from '../store.svelte';
import { CHECK_STATUS_TONE, countsText } from '../checkRun';
import CheckResultReader from './CheckResultReader.svelte';
import { FALLBACK_STAGE_ICON, stageChipClass, stageIconName } from './stageStyle';
import { fetchChecks, checkNames, liveState, onOpenSpecChanged, runChecks } from './openspec.svelte';
import { lastSeen, remember } from './lastSeen';

/**
 * The Checks row of a change (ADR-0090): a chip per check (Code review, Code quality, Code security, Tests, SonarQube
 * and custom check stages) with a dashed circle when it never ran, a tick when up to date, an alert when the code
 * changed after its last run, and what that run found. A chip only ticks it; what never ran or went stale starts
 * ticked. "Run N checks" starts ONE Checks session that runs the ticked checks side by side, as read-only sub-agents,
 * and writes one combined report split by check: the checks change nothing, so their order does not matter. A running
 * chip opens that session, Stop stops it, and the document button reads what the last run found (with a hand-off of
 * the findings to a persona session that fixes them).
 */
let { scopeId, detail }: { scopeId: string; detail: ChangeDetail } = $props();

/** The code can change without anything under openspec/ moving: look again now and then. */
const POLL_MS = 15_000;

let report = $state<ChecksReport | null>(null);
let error = $state<string | null>(null);
let ticked = $state<Record<string, boolean>>({});
let running = $state(false);
let stopping = $state(false);
/** The check whose result the reader shows, by name: its section of the combined report, or what its session wrote. */
let reading = $state<string | null>(null);
const readingCheck = $derived(report?.checks.find((check) => check.name === reading) ?? null);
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
    report = remember(`checks\n${scopeId}\n${change}`, next);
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
  report = lastSeen<ChecksReport>(`checks\n${id}\n${change}`);
  void load(change);
  const rest = keepFresh(POLL_MS, () => load(change));
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === change) void load(change); }, 300);
  return () => {
    if (shown === change) shown = null;
    rest();
    stop();
  };
});

const due = (check: CheckState) => check.enabled && !check.running && (check.run.kind === 'never' || check.run.kind === 'stale');

/** The checks that were due at the last look: only one that becomes due since then is ticked for the user. */
let wasDue = new Set<string>();
/** Ticks are the user's: a change starts with none, as in the legacy tool. */
$effect(() => {
  void changeId;
  ticked = {};
  wasDue = new Set();
});

const picked = $derived(report ? report.checks.filter((check) => ticked[check.name] && check.enabled && !check.running).map((check) => check.name) : []);
const outdated = $derived(report ? report.checks.filter(due).map((check) => check.name) : []);
// The checks that never ran or went stale come ticked: the strip offers what is due, and a click on a chip drops or adds one.
// A check that starts running drops its tick (it is running what was asked), and only a check that becomes due is ticked
// again, so one the user unticked stays unticked while the others run.
$effect(() => {
  const busy = report ? report.checks.filter((check) => check.running).map((check) => check.name) : [];
  untrack(() => {
    if (busy.some((name) => ticked[name])) ticked = Object.fromEntries(Object.entries(ticked).filter(([name]) => !busy.includes(name)));
  });
});
$effect(() => {
  const due = outdated;
  const added = due.filter((name) => !wasDue.has(name));
  wasDue = new Set(due);
  if (added.length) untrack(() => (ticked = { ...ticked, ...Object.fromEntries(added.map((name) => [name, true])) }));
});
/** The Checks sessions working now: several checks share one. */
const live = $derived(report ? [...new Set(report.checks.flatMap((check) => (check.running ? [check.running.sessionId] : [])))] : []);
/** Why nothing can run now (no code repo picked yet, …), when no check can. */
const blocked = $derived(report && !report.checks.some((check) => check.enabled || check.running) ? (report.checks.find((check) => check.waitText)?.waitText ?? null) : null);
const codeNote = $derived(report?.code.find((place) => place.error)?.error ?? null);
const applyAction = $derived(detail.actions.find((action) => action.name === 'Apply') ?? null);
/** Checks are hidden until Apply has completed at least one run, or the tasks are all done (Apply may have run outside howlness). */
const applyRan = $derived(
  (!!detail.tasks && detail.tasks.total > 0 && detail.tasks.done >= detail.tasks.total)
  || detail.sessions.some((session) => session.openspec?.stage === 'Apply' && !liveState(session))
  || (!!applyAction?.lastRun && !applyAction.running)
  || (report?.checks.some((check) => !!check.running || check.run.kind !== 'never') ?? false),
);

const runBadge = (check: CheckState): IconName => (check.run.kind === 'never' ? 'circle-dashed' : check.run.kind === 'stale' ? 'circle-alert' : 'circle-check');
/** Whether the reader has something for a check: a finished run, or a run that ended without an answer but is in a report. */
const readable = (check: CheckState) => check.run.kind !== 'never' || !!check.result?.report;
/** What the last run found, short: the counts by severity, or the status when it found nothing countable. */
function resultText(check: CheckState): string {
  const result = check.result;
  if (!result) return '';
  return countsText(result.counts) || (result.status === 'pass' ? '' : STATUS_LABEL[result.status]);
}

function tooltip(check: CheckState): string {
  const run = check.run;
  const places = report?.code.map((place) => place.name).join(', ') ?? '';
  // A run that could not be done, failed or was stopped does not count as run, but it did happen: say so.
  const head = run.kind === 'never'
    ? (check.result ? 'Has not finished a run on this change yet' : 'Never run for this change')
    : run.kind === 'fresh'
      ? `Up to date: nothing changed outside openspec/${places ? ` in ${places}` : ''} since the run at ${new Date(run.at).toLocaleString()}`
      : `Out of date: ${run.sources.length ? `${run.sources.join(', ')} changed` : 'changed'} after the last run at ${new Date(run.at).toLocaleString()} (the code changed ${new Date(run.changedAt).toLocaleString()})`;
  const found = check.result ? `\nLast run: ${STATUS_LABEL[check.result.status]}${countsText(check.result.counts) ? ` (${countsText(check.result.counts)})` : ''}` : '';
  if (check.running) return `${check.name}: ${check.running.state === 'needs' ? 'its Checks session waits for you' : 'running in a Checks session'}. Click to open it`;
  if (!check.enabled) return `${check.name}: ${check.waitText ?? 'not available yet'}`;
  return `${check.name}: tick it to run it in the next Checks session\n${head}${found}`;
}

function toggle(check: CheckState) {
  if (check.running) return void store.openSession(scopeId, check.running.sessionId);
  ticked = { ...ticked, [check.name]: !ticked[check.name] };
}

async function stopAll() {
  if (!live.length || stopping) return;
  stopping = true;
  try {
    await Promise.all(live.map((id) => store.abortSession(id)));
    await load(detail.id);
  } catch (failure) {
    store.toast('error', `Could not stop the checks: ${failure instanceof Error ? failure.message : String(failure)}`);
  } finally {
    stopping = false;
  }
}

async function run() {
  if (!report || !picked.length || running) return;
  const change = detail.id;
  const scope = scopeId;
  running = true;
  try {
    const since = store.navEpoch;
    const result = await runChecks(scope, change, picked);
    ticked = {};
    for (const session of result.started) store.upsertSession(session);
    if (result.refused.length) store.toast('error', result.refused.map((item) => `${item.name}: ${item.reason}`).join('\n'));
    if (result.started[0]) await store.openSession(scope, result.started[0].id, 'expand', since);
    await load(change);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    running = false;
  }
}
</script>

{#if report && report.checks.length > 0 && applyRan}
  <div class="os-group ws-checks-row" role="group" aria-label="Checks of the code">
    <div class="ws-row-label os-code-label">Checks</div>
    <div class="ws-checks-body">
      <div class="ws-checks-list">
        {#each report.checks as check (check.name)}
          {@const working = !!check.running || (running && picked.includes(check.name))}
          {@const on = !!ticked[check.name] && check.enabled && !check.running}
          {@const found = working ? '' : resultText(check)}
          <div class="ws-check-item">
            <button type="button" class={`ws-action-bubble ws-run-bubble ${stageChipClass(check.name)} run-${check.run.kind} ${working ? 'is-running' : ''}`}
              aria-pressed={check.running ? undefined : on} disabled={!check.enabled && !check.running} data-tip={tooltip(check)} onclick={() => toggle(check)}>
              {#if working}
                <span class="ws-spinner ws-spinner-tiny ws-check-spin" aria-label={check.running?.state === 'needs' ? 'waiting for you' : 'running'}></span>
              {:else}
                <span class="ws-check-mark" aria-hidden="true"><Icon name={on ? 'square-check' : 'square'} size={12} /></span>
              {/if}
              <Icon name={stageIconName(check.name) ?? FALLBACK_STAGE_ICON} size={11} stroke={2} /> {check.name}{#if !working}<span class="ws-run-badge" data-run={check.run.kind}><Icon name={runBadge(check)} size={11} /></span>{/if}
            </button>
            {#if check.running?.state === 'needs'}
              <span class="ws-check-state is-now" data-tip="Its Checks session waits for you">waiting for you</span>
            {:else if found && check.result}
              <Chip tone={CHECK_STATUS_TONE[check.result.status]} title={`What the last run of ${check.name} found`}>{found}</Chip>
            {/if}
            {#if !working && readable(check)}
              <!-- What the finished run found, read here instead of opening its session. Absent until one has run. -->
              <IconButton quiet icon="file-text" size="sm" class="ws-check-result"
                label={`Open what ${check.name} found`}
                title={`Read what ${check.name} found: its part of the combined report, or what its session wrote. Hand the findings to a session that fixes them, or quote them into your next message.`}
                onclick={() => (reading = check.name)} />
            {/if}
          </div>
        {/each}
      </div>
      <div class="ws-checks-actions" role="group" aria-label="Run the ticked checks">
        {#if picked.length > 0}
          <Button class="ws-checks-go" disabled={running} title={`Starts one Checks session that runs ${picked.join(', ')} in parallel, as read-only sub-agents, and writes one combined report split by check. The checks change nothing: hand the report to a session to fix what it found.`} onclick={() => void run()}>
            {#if running}<Spinner size={11} />{:else}<Icon name="play" size={12} />{/if}{running ? 'Starting…' : `Run ${picked.length} check${picked.length === 1 ? '' : 's'}`}
          </Button>
          <Button size="sm" quiet title="Clear the selection" onclick={() => (ticked = {})}>Clear</Button>
        {:else if !live.length}
          {#if blocked}
            <!-- Its first sentence: the full reason is usually on screen already (the Apply step says it too). -->
            <span class="ws-faint small" data-tip={blocked}>{blocked.replace(/[:.][\s\S]*$/, '')}.</span>
          {:else}
            <span class="ws-faint small">Select the checks to run again</span>
          {/if}
        {/if}
        {#if live.length}
          <Button size="sm" quiet action="stop" busy={stopping} title="Stop the running Checks session: the checks that finished keep their results" onclick={() => void stopAll()}>Stop the checks</Button>
        {/if}
      </div>
      {#if codeNote}<span class="ws-faint small" data-tip={codeNote}>{codeNote}</span>{/if}
    </div>
  </div>
{:else if error && applyRan}
  <div class="os-banner err small" role="alert">Checks: {error}</div>
{/if}

{#if readingCheck}
  <CheckResultReader check={readingCheck} {scopeId} change={detail.id} onClose={() => (reading = null)} />
{/if}
