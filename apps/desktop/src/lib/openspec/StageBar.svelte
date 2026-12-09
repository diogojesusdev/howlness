<script lang="ts">
import type { ChangeCost, OpenSpecStep, StepActivity } from '@howlness/protocol';
import { fmtUsd } from '../format';
import Icon from '../components/Icon.svelte';

/** Propose → Apply → Archive, with a dot on each step a session works on (amber: waiting for you). */
let {
  stepIndex,
  label,
  activity = [],
  cost = null,
  onOpenSession,
}: {
  stepIndex: number;
  label: string;
  activity?: StepActivity[];
  /** What the change's sessions cost per step (shown when above zero). */
  cost?: ChangeCost | null;
  onOpenSession?: (sessionId: string) => void;
} = $props();

const costOf = (step: OpenSpecStep) => cost?.steps.find((item) => item.step === step)?.usd ?? 0;

const steps: OpenSpecStep[] = ['Propose', 'Apply', 'Archive'];
const activityOf = (step: OpenSpecStep) => activity.find((item) => item.step === step) ?? null;
</script>

<ol class="os-stagebar" aria-label={`Stage: ${steps[stepIndex] ?? ''}, ${label}`}>
  {#each steps as step, index (step)}
    {@const busy = activityOf(step)}
    <li class="os-stage" class:done={index < stepIndex || (stepIndex === 2 && index === 2)} class:current={index === stepIndex && stepIndex < 2}>
      <span class="os-stage-dot" aria-hidden="true">
        {#if index < stepIndex || (stepIndex === 2 && index === 2)}<Icon name="check" size={11} />{/if}
      </span>
      <span class="os-stage-name">{step}</span>
      {#if index === stepIndex}<span class="os-stage-sub">{label}</span>{/if}
      {#if costOf(step) > 0}<span class="os-cost" title={`What the ${step} sessions of this change cost`}>{fmtUsd(costOf(step))}</span>{/if}
      {#if busy}
        <button type="button" class={`os-activity ${busy.state}`}
          title={`${busy.stage ?? 'A session'} ${busy.state === 'needs' ? 'is waiting for you' : 'is working'}: open it`}
          aria-label={`${step}: ${busy.stage ?? 'session'} ${busy.state === 'needs' ? 'waiting for you' : 'working'}`}
          onclick={() => onOpenSession?.(busy.sessionId)}>
          <span class={`ws-status ${busy.state}`}></span>
        </button>
      {/if}
    </li>
  {/each}
</ol>
