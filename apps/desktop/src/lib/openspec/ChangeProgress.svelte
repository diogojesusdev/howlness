<script lang="ts">
import Loading from '../ui/Loading.svelte';
import Chip from '../ui/Chip.svelte';
import Button from '../ui/Button.svelte';
import type { Snippet } from 'svelte';
import type { ChangeDetail, OpenSpecStep, StageAction } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import QuickArchive from './QuickArchive.svelte';

import StepMenu, { type StepMenuItem } from './StepMenu.svelte';
import { checkNames, ChangeWatch, openStageDraft, setReviewOverride, startNext } from './openspec.svelte';
import { actionHint, menuActions, STEPS, stepState, stepSub } from './steps';
import { stageActionLabel, stageIconName } from './stageStyle';

/**
 * Where a change stands and what can run next, after the legacy tool's step
 * rail: Propose, Apply and Archive, each with its state, a short line
 * ("96/97 tasks", "ready to archive"), an Open or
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
  qaCount = 0,
  qaOpen = false,
  onQa,
  after,
  beforeNext,
}: {
  scopeId: string;
  change: string;
  detail?: ChangeDetail | null;
  compact?: boolean;
  qaCount?: number;
  qaOpen?: boolean;
  onQa?: () => void;
  after?: Snippet<[ChangeDetail]>;
  /** Drawn between the step rail and the Next button (the task bar). */
  beforeNext?: Snippet<[ChangeDetail]>;
} = $props();

const watch = new ChangeWatch();
/** The props as values: a parent that rebuilds the object it reads them from must not re-attach or close a dialog. */
const scopeKey = $derived(scopeId);
const changeKey = $derived(change);

$effect(() => {
  if (given !== undefined) return;
  return watch.attach(scopeKey, changeKey);
});

const detail = $derived(given !== undefined ? given : watch.detail);
let startingNext = $state(false);
/** The Quick archive confirmation, asked from the Archive step's menu. */
let quickArchive = $state(false);

// The Quick archive question belongs to the change it was asked for: another change starts without it.
$effect(() => {
  void scopeKey;
  void changeKey;
  quickArchive = false;
});

const nextAction = $derived(detail?.next ? detail.actions.find((action) => action.name === detail.next!.name) ?? null : null);
const activityOf = (step: OpenSpecStep) => detail?.activity.find((item) => item.step === step) ?? null;

function openSession(sessionId: string) {
  void store.openSession(scopeId, sessionId);
}

/**
 * A stage of a step's menu: open its session while it runs, else put its composed prompt in the draft composer (the
 * engine builds it; nothing is created until the user sends it).
 */
function pick(action: StageAction) {
  if (action.running) openSession(action.running.sessionId);
  else if (action.enabled) void openStageDraft(scopeId, detail!.id, action.name).catch((error) => store.toast('error', error instanceof Error ? error.message : String(error)));
}

function menuItems(step: OpenSpecStep): StepMenuItem[] {
  if (!detail) return [];
  const items: StepMenuItem[] = menuActions(detail.actions, step, detail.next?.name, checkNames.names(scopeId, detail.id)).map((action) => ({
    label: stageActionLabel(action.name),
    icon: action.icon,
    iconName: stageIconName(action.name),
    hint: actionHint(action),
    disabled: !action.enabled && !action.running,
    title: action.running
      ? `${stageActionLabel(action.name)} is ${action.running.state === 'needs' ? 'waiting for you' : 'running'}: open its session`
      : action.enabled
        ? action.followUp ? `${action.followUp.reason}: starts a follow-up session` : `Start ${stageActionLabel(action.name)}`
        : action.waitText ?? 'not available yet',
    run: () => pick(action),
  }));
  if (step === 'Archive' && !detail.archived) {
    const archive = detail.actions.find((action) => action.name === 'Archive');
    const ready = !!archive?.enabled && !archive.running;
    items.push({
      label: 'Quick archive',
      iconName: 'zap',
      hint: ready ? 'CLI, no agent' : archive?.running ? 'working' : archive?.waitText ?? 'not available yet',
      disabled: !ready,
      title: ready ? 'Archive with the OpenSpec CLI right now (openspec archive --json -y), without an agent session' : `Quick archive waits: ${archive?.waitText ?? 'not available yet'}`,
      run: () => (quickArchive = true),
    });
  }
  return items;
}

/** Next, like every stage button: a stage opens its prompt in the composer (a repeat run says so on the marker). */
async function runNext() {
  if (!detail?.next?.enabled || startingNext || nextAction?.running) return;
  startingNext = true;
  try {
    await startNext(scopeId, detail);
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
    <Loading what="the change" />
  {/if}
{:else}
  <div class="ws-stepper-wrap os-progress-block" class:compact>
    <ol class="ws-stepper ws-rail-steps os-steps" aria-label={`Stage: ${STEPS[detail.stepIndex] ?? ''}, ${detail.label}`}>
      {#each STEPS as step, index (step)}
        {@const state = stepState(detail, index)}
        {@const busy = activityOf(step)}
        {@const sub = busy ? (busy.state === 'needs' ? '' : 'working…') : stepSub(detail, index)}
        {@const items = detail.archived ? [] : menuItems(step)}
        <li class={`ws-stage ws-rail-step os-stage ${state} ${busy ? `busy ${busy.state}` : ''}`} aria-current={state === 'current' ? 'step' : undefined}>
          <span class="ws-stage-num" aria-hidden="true">
            {#if busy?.state === 'needs'}<span class="ws-ask-icon">?</span>{:else if busy}<span class="ws-spinner"></span>{:else if state === 'done'}<Icon name="check" size={12} />{:else}{index + 1}{/if}
          </span>
          <span class="ws-rail-text">
            <strong class="ws-stage-name">{step}</strong>
            <span class="ws-stage-sub" title={sub}>{sub}</span>
          </span>
          {#if step === 'Propose' && onQa && qaCount > 0}
            <button type="button" class="ws-action-bubble ws-qa-bubble ws-stage-qa" aria-pressed={qaOpen}
              aria-label={`Clarify questions and answers (${qaCount})`} title="Show the questions and answers recorded in Clarify"
              onclick={onQa}><Icon name="message-circle-question" size={12} /> Clarify · {qaCount}</button>
          {/if}
          {#if busy}
            <Button size="sm" class="ws-stage-open os-activity" onclick={() => openSession(busy.sessionId)} title={busy.state === 'needs' ? `${busy.stage ?? 'A session'} asks you something: open the question` : `Open the ${busy.stage ?? 'session'} working on this step`} aria-label={`${step}: ${busy.stage ?? 'session'} ${busy.state === 'needs' ? 'waiting for you' : 'working'}`}>
              {busy.state === 'needs' ? 'Answer' : 'Open'}
            </Button>
          {/if}
          {#if items.length > 0}<StepMenu label={`Other actions of ${step}`} {items} />{/if}
        </li>
      {/each}
    </ol>

    {#if beforeNext}{@render beforeNext(detail)}{/if}
    {#if !detail.archived}
      <div class="ws-next-row os-next" role="group" aria-label="What to do">
        {#if detail.next}
          {@const running = !!nextAction?.running}
          <button type="button" class={`ws-next-btn os-next-btn ${running || startingNext ? 'is-running' : ''}`}
            aria-disabled={!detail.next.enabled && !running} disabled={startingNext || running}
            title={running ? `${detail.next.name}: a session is working on it` : detail.next.enabled ? (detail.next.checks ? `Run ${detail.next.checks.join(', ')}, one after another` : `${detail.next.name}: start it`) : `${detail.next.text}: ${detail.next.waitText ?? 'not available yet'}`}
            onclick={() => void runNext()}>
            {#if startingNext || running}<span class="ws-spinner" aria-hidden="true"></span>{:else}<Icon name={stageIconName(detail.next?.name) ?? 'play'} size={11} />{/if}
            Next: {detail.next.text}
          </button>
        {/if}
      </div>
      {#if detail.reviewGate}
        <div class="ws-lock-row">
          <span class="ws-faint small"><span aria-hidden="true">🔒</span> Apply is locked: {detail.reviewGate}</span>
          <Button size="sm" title="Start Apply even though review.md does not pass (stored for this change)" onclick={() => void setOverride(true)}>Apply anyway</Button>
        </div>
      {:else if detail.reviewOverride}
        <div class="ws-lock-row">
          <Chip tone="warn" title="The review gate is open for this change">Apply anyway is on
            <button type="button" class="os-link small" onclick={() => void setOverride(false)}>undo</button></Chip>
        </div>
      {/if}
      <QuickArchive {scopeId} {detail} bind:asking={quickArchive} />
    {:else}
      <p class="ws-faint small os-archived-note"><Icon name="check" size={12} /> This change is archived</p>
    {/if}
    {#if after}{@render after(detail)}{/if}
  </div>
{/if}
