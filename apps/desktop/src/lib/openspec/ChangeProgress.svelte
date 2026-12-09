<script lang="ts">
import type { Snippet } from 'svelte';
import type { ChangeDetail, OpenSpecStep, StageAction } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import StageBar from './StageBar.svelte';
import StageDialog from './StageDialog.svelte';
import QuickArchive from './QuickArchive.svelte';
import { ChangeWatch, setReviewOverride, startStage } from './openspec.svelte';

/**
 * Where a change stands and what can run next: the step bar with live
 * activity, the Next action, every stage button (with the engine's reason when
 * it cannot start) and "Apply anyway". Self-contained: give it `scopeId` and
 * `change` and it loads and refreshes its own data; a parent that already has
 * the detail passes `detail` instead. `after` renders below it (Phase 3 mounts
 * the Checks strip there). Starting a stage selects the new session in the
 * Sessions tab.
 */
let {
  scopeId,
  change,
  detail: given = undefined,
  compact = false,
  after,
}: {
  scopeId: string;
  change: string;
  detail?: ChangeDetail | null;
  compact?: boolean;
  after?: Snippet<[ChangeDetail]>;
} = $props();

const STEPS: OpenSpecStep[] = ['Propose', 'Apply', 'Archive'];
const watch = new ChangeWatch();

$effect(() => {
  if (given !== undefined) return;
  return watch.attach(scopeId, change);
});

const detail = $derived(given !== undefined ? given : watch.detail);
let dialog = $state<string | null>(null);
let startingNext = $state(false);

const actionsOf = (step: OpenSpecStep) => detail?.actions.filter((action) => action.step === step) ?? [];
const nextAction = $derived(detail?.next ? detail.actions.find((action) => action.name === detail.next!.name) ?? null : null);

function openSession(sessionId: string) {
  void store.openSession(scopeId, sessionId);
}

function actionTitle(action: StageAction): string {
  if (action.running) return `${action.name} is ${action.running.state === 'needs' ? 'waiting for you' : 'running'}: open its session`;
  if (!action.enabled) return action.waitText ?? 'not available yet';
  if (action.followUp) return `${action.followUp.reason}: starts a follow-up session`;
  return `Start ${action.name}`;
}

function clickAction(action: StageAction) {
  if (action.running) {
    openSession(action.running.sessionId);
    return;
  }
  if (action.enabled) dialog = action.name;
}

/** Next starts the stage straight away, unless it would repeat work: then the dialog asks first. */
async function runNext() {
  if (!detail?.next?.enabled || startingNext) return;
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
  <div class="os-progress-block" class:compact>
    <StageBar stepIndex={detail.stepIndex} label={detail.label} activity={detail.activity} cost={detail.cost ?? null} onOpenSession={openSession} />
    {#if !detail.archived}
      <section class="os-actions" aria-label="Stage actions">
        {#if detail.next}
          <div class="os-next">
            <button type="button" class="ws-next-btn os-next-btn" aria-disabled={!detail.next.enabled} disabled={startingNext}
              title={detail.next.enabled ? `Start ${detail.next.name}` : (detail.next.waitText ?? '')} onclick={() => void runNext()}>
              {#if startingNext}<Spinner size={11} />{:else}<Icon name="play" size={12} />{/if}Next: {detail.next.text}
            </button>
            {#if !detail.next.enabled && detail.next.waitText}
              <span class="os-wait" role="status"><Icon name="clock" size={12} />{detail.next.waitText}</span>
            {/if}
            {#if detail.reviewGate}
              <button type="button" class="ws-btn-small" title="Start Apply even though review.md does not pass (stored for this change)"
                onclick={() => void setOverride(true)}>
                <Icon name="triangle-alert" size={12} />Apply anyway
              </button>
            {:else if detail.reviewOverride}
              <span class="hl-chip warn" title="The review gate is open for this change">Apply anyway is on
                <button type="button" class="os-link small" onclick={() => void setOverride(false)}>undo</button></span>
            {/if}
          </div>
        {/if}
        <div class="os-step-actions">
          {#each STEPS as step (step)}
            <div class="os-step-group" role="group" aria-label={`${step} actions`}>
              <span class="os-step-label">{step}</span>
              {#each actionsOf(step) as action (action.name)}
                <button type="button" class="ws-btn-tiny os-action" class:running={!!action.running} class:off={!action.enabled && !action.running}
                  aria-disabled={!action.enabled && !action.running} title={actionTitle(action)} onclick={() => clickAction(action)}>
                  {#if action.running}<span class={`ws-status ${action.running.state}`}></span>{:else if action.icon}<span aria-hidden="true">{action.icon}</span>{/if}
                  {action.name}
                  {#if action.followUp && !action.running}<Icon name="rotate-cw" size={10} />{/if}
                </button>
              {/each}
              {#if step === 'Archive'}<QuickArchive {scopeId} {detail} />{/if}
            </div>
          {/each}
        </div>
      </section>
    {/if}
    {#if after}{@render after(detail)}{/if}
  </div>
  {#if dialog}
    <StageDialog {scopeId} change={detail.id} stage={dialog} onClose={() => (dialog = null)} />
  {/if}
{/if}
