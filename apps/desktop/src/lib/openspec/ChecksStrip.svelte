<script lang="ts">
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import type { ChangeDetail, CheckState, ChecksReport } from '@howlness/protocol';
import { store } from '../store.svelte';
import CheckResultReader from './CheckResultReader.svelte';
import StageDialog from './StageDialog.svelte';
import { stageClass, stageIcon } from './stageStyle';
import { fetchChecks, checkNames, liveState, onOpenSpecChanged, runChecks, saveCheckPrefs } from './openspec.svelte';
import { lastSeen, remember } from './lastSeen';

/**
 * The Checks row of a change, MAI Workstation's Stepper checks: a chip per
 * code check (Code review, Code quality, SonarQube and custom check stages)
 * with ○ never run, ✓ up to date, ↻ out of date because the code changed
 * after the last run. A chip only ticks it (☐/☑); what
 * never ran or went stale starts ticked, and "Start N sessions" starts the ticked ones each
 * in its own session, one after another in the order ▲ ▼ set for this folder:
 * the checks never run side by side, as one can change the code another one
 * reads. The running check shows only a spinner (plus "waiting for you" when it asks), the ones waiting
 * show ⏳ and "queued #n". A running check opens its session, ✕ stops and
 * deletes it, and the document button opens what the finished run produced (the reader, which also leads to its session).
 */
let { scopeId, detail }: { scopeId: string; detail: ChangeDetail } = $props();

/** The code can change without anything under openspec/ moving: look again now and then. */
const POLL_MS = 8000;

let report = $state<ChecksReport | null>(null);
let error = $state<string | null>(null);
let ticked = $state<Record<string, boolean>>({});
let running = $state(false);
/** The check being cancelled: asked first, then deleting its sessions. */
let cancel = $state<{ name: string; busy: boolean } | null>(null);
/** "Edit prompt first": the one ticked check opens in the stage dialog. */
let editing = $state<string | null>(null);
/** The check whose result the reader shows, by name: what it wrote (a review file) or its session's answer. */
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
  const timer = setInterval(() => { if (!document.hidden && store.tab === 'workspace') void load(change); }, POLL_MS);
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === change) void load(change); }, 300);
  return () => {
    if (shown === change) shown = null;
    clearInterval(timer);
    stop();
  };
});

const due = (check: CheckState) => check.enabled && !check.running && (check.run.kind === 'never' || check.run.kind === 'stale');

/** Ticks are the user's: a change starts with none, as in MAI. */
$effect(() => {
  void changeId;
  ticked = {};
  cancel = null;
  editing = null;
});

const picked = $derived(report ? report.checks.filter((check) => ticked[check.name] && check.enabled && !check.running).map((check) => check.name) : []);
const outdated = $derived(report ? report.checks.filter(due).map((check) => check.name) : []);
// The checks that never ran or went stale come ticked: the strip offers what is due, and a click on a chip drops or adds one.
let seededFor = '';
$effect(() => {
  const key = outdated.join('\n');
  if (key === seededFor) return;
  seededFor = key;
  ticked = Object.fromEntries(outdated.map((name) => [name, true]));
});
const codeNote = $derived(report?.code.find((place) => place.error)?.error ?? null);
/** Repos with changes that are in no commit: a review of them cannot be tied to a commit, and quality fixes mix in with them. */
const uncommitted = $derived((report?.code ?? []).filter((place) => (place.dirty ?? 0) > 0));
const uncommittedNote = $derived(uncommitted.map((place) => `${place.name}: ${place.dirty} uncommitted file${place.dirty === 1 ? '' : 's'}`).join(', '));
const applyAction = $derived(detail.actions.find((action) => action.name === 'Apply') ?? null);
/** Checks are hidden until Apply has completed at least one run, or the tasks are all done (Apply may have run outside howlness). */
const applyRan = $derived(
  (!!detail.tasks && detail.tasks.total > 0 && detail.tasks.done >= detail.tasks.total)
  || detail.sessions.some((session) => session.openspec?.stage === 'Apply' && !liveState(session))
  || (!!applyAction?.lastRun && !applyAction.running)
  || (report?.checks.some((check) => !!check.running || check.run.kind !== 'never') ?? false),
);

const runBadge = (check: CheckState) => (check.run.kind === 'never' ? '○' : check.run.kind === 'stale' ? '↻' : '✓');
/** The latest finished session of a check, for ↩. */
const lastSession = (check: CheckState) => (check.run.kind !== 'never' ? check.run.sessionId : null);

function tooltip(check: CheckState): string {
  const run = check.run;
  const pair = check.stages ? `Runs ${check.stages.join(', then ')} as one operation: what the fixer changes inside it does not make the review out of date.\n` : '';
  const places = report?.code.map((place) => place.name).join(', ') ?? '';
  const head = run.kind === 'never'
    ? 'Never run for this change'
    : run.kind === 'fresh'
      ? `Up to date: nothing changed outside openspec/${places ? ` in ${places}` : ''} since the run at ${new Date(run.at).toLocaleString()}`
      : `Out of date: ${run.sources.length ? `${run.sources.join(', ')} changed` : 'changed'} after the last run at ${new Date(run.at).toLocaleString()} (the code changed ${new Date(run.changedAt).toLocaleString()})`;
  if (check.running) return `${pair}${check.name}: ${check.running.state === 'needs' ? 'it waits for you' : 'a session is working on it'}. Click to open its session`;
  if (!check.enabled) return `${pair}${check.name}: ${check.waitText ?? 'not available yet'}`;
  return `${pair}${check.name}: tick it to run it again in a new session, apart from the one that wrote the code\n${head}`;
}

function toggle(check: CheckState) {
  if (check.running) return void store.openSession(scopeId, check.running.sessionId);
  ticked = { ...ticked, [check.name]: !ticked[check.name] };
}

async function cancelCheck(check: CheckState) {
  if (!check.running) return;
  cancel = { name: check.name, busy: true };
  try {
    await store.deleteSessions([check.running.sessionId]);
    await load(detail.id);
  } catch (failure) {
    store.toast('error', `Could not cancel ${check.name}: ${failure instanceof Error ? failure.message : String(failure)}`);
  } finally {
    cancel = null;
  }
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
        {#each report.checks as check, index (check.name)}
          {@const working = !!check.running || (running && picked.includes(check.name))}
          {@const wait = report.queued.indexOf(check.name)}
          {@const on = !!ticked[check.name] && check.enabled && !check.running}
          <div class="ws-check-item" class:is-queued={wait >= 0}>
            <button type="button" class={`ws-action-bubble ws-run-bubble ${stageClass(check.name)} run-${check.run.kind} ${working ? 'is-running' : ''}`}
              aria-pressed={check.running || wait >= 0 ? undefined : on} disabled={!check.enabled && !check.running} title={tooltip(check)} onclick={() => toggle(check)}>
              {#if working}
                <span class="ws-spinner ws-spinner-tiny ws-check-spin" aria-label={check.running?.state === 'needs' ? 'waiting for you' : 'running'}></span>
              {:else if wait >= 0}
                <span class="ws-check-mark" aria-hidden="true">⏳</span>
              {:else}
                <span class="ws-check-mark" aria-hidden="true">{on ? '☑' : '☐'}</span>
              {/if}
              <span aria-hidden="true">{check.icon ?? stageIcon(check.name) ?? ''}</span> {check.name}{#if !working && wait < 0}<span class="ws-run-badge">{runBadge(check)}</span>{/if}
              {#if check.stages}
                <!-- One check, two stages: how far into the pair this run is (quality first, then the review). -->
                <span class="ws-check-steps" title={`${check.stages.map((stage, index) => `${index < (check.stagesDone ?? 0) ? '✓' : '·'} ${stage}`).join('\n')}\n\nOne operation: quality first, then the review, so the verdict reads the code the fixer left.`}>{check.stagesDone ?? 0}/{check.stages.length}</span>
              {/if}
            </button>
            {#if check.running}
              {#if check.running.state === 'needs'}
                <span class="ws-check-state is-now" title={`${check.name} waits for you`}>waiting for you</span>
              {/if}
            {:else if wait >= 0}
              <span class="ws-check-state is-wait" title={`${check.name} starts when the check before it finishes: the checks run one at a time`}>queued #{wait + 1}</span>
            {/if}
            {#if !working && lastSession(check)}
              <!-- What the finished run produced, read here instead of opening its session. Absent until one has run. -->
              <IconButton quiet icon="file-text" size="sm" class="ws-check-result"
                label={`Open what ${check.name} produced`}
                title={`Read what ${check.name} produced: its review file, or its session's answer when it wrote none. Quote a line range or the whole thing into your next message.`}
                onclick={() => (reading = check.name)} />
            {/if}
            {#if check.running}
              {#if cancel?.name === check.name}
                <span class="ws-check-cancel" role="group" aria-label={`Cancel ${check.name}`}>
                  {#if cancel.busy}
                    <span class="ws-faint small">Deleting…</span>
                  {:else}
                    <Button variant="danger" size="sm" title={`Stops ${check.name} and deletes its session`} onclick={() => void cancelCheck(check)}>Cancel and delete</Button>
                    <Button size="sm" onclick={() => (cancel = null)}>Keep</Button>
                  {/if}
                </span>
              {:else}
                <IconButton quiet icon="x" size="sm" class="ws-check-cancel-btn"
                  label={`Cancel ${check.name}`} title={`Cancel ${check.name}: stop it and delete its session`}
                  onclick={() => (cancel = { name: check.name, busy: false })} />
              {/if}
            {/if}
            {#if report.checks.length > 1}
              <span class="ws-check-move" role="group" aria-label={`Order of ${check.name}`}>
                <IconButton quiet icon="chevron-up" size="sm" disabled={index === 0}
                  label={`Move ${check.name} up`} title={`Run ${check.name} earlier`} onclick={() => void move(check.name, -1)} />
                <IconButton quiet icon="chevron-down" size="sm" disabled={index === report.checks.length - 1}
                  label={`Move ${check.name} down`} title={`Run ${check.name} later`} onclick={() => void move(check.name, 1)} />
              </span>
            {/if}
          </div>
        {/each}
      </div>
      <div class="ws-checks-actions" role="group" aria-label="Run the ticked checks">
        {#if picked.length > 0}
          <Button class="ws-checks-go" disabled={running} title={`Creates ${picked.length} separate session${picked.length === 1 ? '' : 's'} (${picked.join(' → ')}), one after the other, top to bottom: the checks never run side by side`} onclick={() => void run()}>
            {#if running}<Spinner size={11} />{:else}<Icon name="play" size={12} />{/if}{running ? 'Starting…' : `Run ${picked.length} check${picked.length === 1 ? '' : 's'}`}
          </Button>
          {#if picked.length === 1}
            <Button size="sm" quiet title="Open the prompt first, to edit it before it is sent" onclick={() => { editing = picked[0]!; ticked = {}; }}>Edit prompt first</Button>
          {/if}
          <Button size="sm" quiet title="Clear the selection" onclick={() => (ticked = {})}>Clear</Button>
        {:else}
          <span class="ws-faint small">Select the checks to run again</span>
        {/if}
      </div>
      {#if picked.length > 0 && uncommitted.length}
        <!-- Never a block: Code quality leaves its fixes uncommitted on purpose, and the review after it reads them. -->
        <div class="os-banner warn small" role="status"
          title={uncommitted.map((place) => `${place.name}: ${(place.dirtyFiles ?? []).join(', ')}${(place.dirty ?? 0) > (place.dirtyFiles ?? []).length ? ', …' : ''}`).join('\n')}>
          <Icon name="triangle-alert" size={12} />
          <span><strong>{uncommittedNote}.</strong> A review of them is tied to no commit, and quality fixes will mix with them in git. Commit first to keep them apart.</span>
        </div>
      {/if}
      {#if codeNote}<span class="ws-faint small" title={codeNote}>{codeNote}</span>{/if}
    </div>
  </div>
{:else if error && applyRan}
  <div class="os-banner err small" role="alert">Checks: {error}</div>
{/if}

{#if editing}
  <StageDialog {scopeId} change={detail.id} stage={editing} onClose={() => (editing = null)} />
{/if}

{#if readingCheck}
  <CheckResultReader check={readingCheck} {scopeId} change={detail.id} onClose={() => (reading = null)} />
{/if}
