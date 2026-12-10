<script lang="ts">
import type { Snippet } from 'svelte';
import type { ChangeDetail, OpenSpecStep, StageAction } from '@howlness/protocol';
import { fmtCredits, fmtUsd } from '../format';
import { store } from '../store.svelte';
import Spinner from '../components/Spinner.svelte';
import QuickArchive from './QuickArchive.svelte';
import StageDialog from './StageDialog.svelte';
import StepMenu, { type StepMenuItem } from './StepMenu.svelte';
import { checkNames, ChangeWatch, setReviewOverride, startStage } from './openspec.svelte';
import { actionHint, menuActions, STEPS, stepState, stepSub } from './steps';

/**
 * Where a change stands and what can run next, after MAI Workstation's step
 * rail: Propose, Apply and Archive, each with its state, a short line
 * ("96/97 tasks", "ready to archive"), what its sessions cost, an Open or
 * Answer button while a session works on it, and a ⋯ menu with the other
 * actions of that step. Under the rail one "Next: …" button starts the next
 * useful stage. Self-contained: give it `scopeId` and `change` and it loads
 * and refreshes its own data; a parent that already has the detail passes
 * `detail` instead. `after` renders below it (the checks, the code and the
 * repos). Starting a stage selects the new session in the Sessions tab.
 */
let {
  scopeId,
  change,
  detail: given = undefined,
  compact = false,
  qa = {},
  qaStep = null,
  onQa,
  after,
}: {
  scopeId: string;
  change: string;
  detail?: ChangeDetail | null;
  compact?: boolean;
  /** Questions answered during each step: a 💬 bubble that shows them in place of the chat. */
  qa?: Partial<Record<OpenSpecStep, number>>;
  /** The step whose questions are shown now. */
  qaStep?: OpenSpecStep | null;
  onQa?: (step: OpenSpecStep) => void;
  after?: Snippet<[ChangeDetail]>;
} = $props();

const watch = new ChangeWatch();

$effect(() => {
  if (given !== undefined) return;
  return watch.attach(scopeId, change);
});

const detail = $derived(given !== undefined ? given : watch.detail);
let dialog = $state<string | null>(null);
let startingNext = $state(false);
/** The Quick archive confirmation, asked from the Archive step's menu. */
let quickArchive = $state(false);

// A question or a dialog belongs to the change it was asked for: another change starts without them.
$effect(() => {
  void scopeId;
  void change;
  quickArchive = false;
  dialog = null;
});

const nextAction = $derived(detail?.next ? detail.actions.find((action) => action.name === detail.next!.name) ?? null : null);
/** What this step's sessions cost: credits when they ran on Copilot, else USD. */
const costOf = (step: OpenSpecStep) => detail?.cost?.steps.find((item) => item.step === step) ?? null;
const activityOf = (step: OpenSpecStep) => detail?.activity.find((item) => item.step === step) ?? null;

function openSession(sessionId: string) {
  void store.openSession(scopeId, sessionId);
}

/** A stage of a step's menu: open its session while it runs, else the dialog that starts it. */
function pick(action: StageAction) {
  if (action.running) openSession(action.running.sessionId);
  else if (action.enabled) dialog = action.name;
}

function menuItems(step: OpenSpecStep): StepMenuItem[] {
  if (!detail) return [];
  const items: StepMenuItem[] = menuActions(detail.actions, step, detail.next?.name, checkNames.names(scopeId, detail.id)).map((action) => ({
    label: action.name,
    icon: action.icon,
    hint: actionHint(action),
    disabled: !action.enabled && !action.running,
    title: action.running
      ? `${action.name} is ${action.running.state === 'needs' ? 'waiting for you' : 'running'}: open its session`
      : action.enabled
        ? action.followUp ? `${action.followUp.reason}: starts a follow-up session` : `Start ${action.name}`
        : action.waitText ?? 'not available yet',
    run: () => pick(action),
  }));
  if (step === 'Archive' && !detail.archived) {
    const archive = detail.actions.find((action) => action.name === 'Archive');
    const ready = !!archive?.enabled && !archive.running;
    items.push({
      label: 'Quick archive',
      icon: '⚡',
      hint: ready ? 'CLI, no agent' : archive?.running ? 'working' : archive?.waitText ?? 'not available yet',
      disabled: !ready,
      title: ready ? 'Archive with the OpenSpec CLI right now (openspec archive --json -y), without an agent session' : `Quick archive waits: ${archive?.waitText ?? 'not available yet'}`,
      run: () => (quickArchive = true),
    });
  }
  return items;
}

/** Next starts the stage straight away, unless it would repeat work: then the dialog asks first. */
async function runNext() {
  if (!detail?.next?.enabled || startingNext || nextAction?.running) return;
  if (nextAction?.followUp) {
    dialog = detail.next.name;
    return;
  }
  startingNext = true;
  try {
    await startStage(scopeId, detail.id, detail.next.name);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    startingNext = false;
  }
}

async function setOverride(on: boolean) {
  if (!detail) return;
  try {
    await setReviewOverride(scopeId, detail.id, on);
    if (given === undefined) await watch.load();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}
</script>

{#if !detail}
  {#if watch.error}
    <div class="os-banner err" role="alert">{watch.error}</div>
  {:else}
    <p class="ws-faint small"><Spinner size={11} /> Reading the change…</p>
  {/if}
{:else}
  <div class="ws-stepper-wrap os-progress-block" class:compact>
    <ol class="ws-stepper ws-rail-steps os-steps" aria-label={`Stage: ${STEPS[detail.stepIndex] ?? ''}, ${detail.label}`}>
      {#each STEPS as step, index (step)}
        {@const state = stepState(detail, index)}
        {@const busy = activityOf(step)}
        {@const cost = costOf(step)}
        {@const sub = busy ? (busy.state === 'needs' ? '' : 'working…') : stepSub(detail, index)}
        {@const items = detail.archived ? [] : menuItems(step)}
        <li class={`ws-stage ws-rail-step os-stage ${state} ${busy ? `busy ${busy.state}` : ''}`} aria-current={state === 'current' ? 'step' : undefined}>
          <span class="ws-stage-num" aria-hidden="true">
            {#if busy?.state === 'needs'}<span class="ws-ask-icon">?</span>{:else if busy}<span class="ws-spinner"></span>{:else if state === 'done'}✓{:else}{index + 1}{/if}
          </span>
          <span class="ws-rail-text">
            <strong class="ws-stage-name">{step}</strong>
            <span class="ws-stage-sub" title={sub}>{sub}</span>
          </span>
          {#if (cost?.credits ?? 0) > 0}
            <span class="ws-credits os-cost" title={`AI credits spent by the ${step} sessions of this change`}>{fmtCredits(cost?.credits)}</span>
          {:else if (cost?.usd ?? 0) > 0}
            <span class="ws-credits os-cost" title={`What the ${step} sessions of this change cost`}>{fmtUsd(cost?.usd ?? 0)}</span>
          {/if}
          {#if onQa && (qa[step] ?? 0) > 0}
            <button type="button" class="ws-action-bubble ws-qa-bubble ws-stage-qa" aria-pressed={qaStep === step}
              title={`${qa[step]} question${qa[step] === 1 ? '' : 's'} answered during ${step}: show them in place of the chat`}
              onclick={() => onQa(step)}><span aria-hidden="true">💬</span> {qa[step]}</button>
          {/if}
          {#if busy}
            <button type="button" class="ws-btn-tiny ws-stage-open os-activity" onclick={() => openSession(busy.sessionId)}
              title={busy.state === 'needs' ? `${busy.stage ?? 'A session'} asks you something: open the question` : `Open the ${busy.stage ?? 'session'} working on this step`}
              aria-label={`${step}: ${busy.stage ?? 'session'} ${busy.state === 'needs' ? 'waiting for you' : 'working'}`}>
              {busy.state === 'needs' ? 'Answer' : 'Open'}
            </button>
          {/if}
          {#if items.length > 0}<StepMenu label={`Other actions of ${step}`} {items} />{/if}
        </li>
      {/each}
    </ol>

    {#if (detail.cost?.credits ?? 0) > 0 || (detail.cost?.total ?? 0) > 0}
      <p class="os-cost-total ws-faint small">
        {#if (detail.cost?.credits ?? 0) > 0}
          <span title="AI credits spent by every session of this change">Copilot: {fmtCredits(detail.cost?.credits)}</span>
        {/if}
        {#if (detail.cost?.total ?? 0) > 0}
          <span title="What every session of this change cost">Total: {fmtUsd(detail.cost?.total ?? 0)}</span>
        {/if}
      </p>
      {#if (detail.cost?.sessions?.length ?? 0) > 1}
        <details class="os-cost-sessions">
          <summary class="ws-faint small">Per session ({detail.cost?.sessions?.length})</summary>
          <ul>
            {#each detail.cost?.sessions ?? [] as row (row.id ?? 'removed')}
              <li>
                {#if row.id}
                  <button type="button" class="os-cost-name" title="Open this session" onclick={() => openSession(row.id!)}>{row.title || 'Session'}</button>
                {:else}
                  <span class="os-cost-name" title="Sessions that were deleted still count towards the total">{row.title}</span>
                {/if}
                {#if row.stage}<span class="ws-faint">{row.stage}</span>{/if}
                <span class="ws-credits">{(row.credits ?? 0) > 0 ? fmtCredits(row.credits) : fmtUsd(row.usd)}</span>
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    {/if}

    {#if !detail.archived}
      <div class="ws-next-row os-next" role="group" aria-label="What to do">
        {#if detail.next}
          {@const running = !!nextAction?.running}
          <button type="button" class={`ws-next-btn os-next-btn ${running || startingNext ? 'is-running' : ''}`}
            aria-disabled={!detail.next.enabled && !running} disabled={startingNext || running}
            title={running ? `${detail.next.name}: a session is working on it` : detail.next.enabled ? `${detail.next.name}: start it` : `${detail.next.name}: ${detail.next.waitText ?? 'not available yet'}`}
            onclick={() => void runNext()}>
            {#if startingNext || running}<span class="ws-spinner" aria-hidden="true"></span>{:else}<span aria-hidden="true">{nextAction?.icon ?? '▶'}</span>{/if}
            Next: {detail.next.text}
          </button>
        {/if}
      </div>
      {#if detail.reviewGate}
        <div class="ws-lock-row">
          <span class="ws-faint small"><span aria-hidden="true">🔒</span> Apply is locked: {detail.reviewGate}</span>
          <button type="button" class="ws-btn-tiny" title="Start Apply even though review.md does not pass (stored for this change)"
            onclick={() => void setOverride(true)}>Apply anyway</button>
        </div>
      {:else if detail.reviewOverride}
        <div class="ws-lock-row">
          <span class="hl-chip warn" title="The review gate is open for this change">Apply anyway is on
            <button type="button" class="os-link small" onclick={() => void setOverride(false)}>undo</button></span>
        </div>
      {/if}
      <QuickArchive {scopeId} {detail} bind:asking={quickArchive} />
    {:else}
      <p class="ws-faint small os-archived-note"><span aria-hidden="true">✓</span> This change is archived</p>
    {/if}
    {#if after}{@render after(detail)}{/if}
  </div>
  {#if dialog}
    <StageDialog {scopeId} change={detail.id} stage={dialog} onClose={() => (dialog = null)} />
  {/if}
{/if}
