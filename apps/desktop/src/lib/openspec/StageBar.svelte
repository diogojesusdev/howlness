<script lang="ts">
import type { OpenSpecStep } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';

/** Read-only Propose → Apply → Archive bar. Phase 2 adds actions and activity dots. */
let { stepIndex, label }: { stepIndex: number; label: string } = $props();

const steps: OpenSpecStep[] = ['Propose', 'Apply', 'Archive'];
</script>

<ol class="os-stagebar" aria-label={`Stage: ${steps[stepIndex] ?? ''}, ${label}`}>
  {#each steps as step, index (step)}
    <li class="os-stage" class:done={index < stepIndex || (stepIndex === 2 && index === 2)} class:current={index === stepIndex && stepIndex < 2}>
      <span class="os-stage-dot" aria-hidden="true">
        {#if index < stepIndex || (stepIndex === 2 && index === 2)}<Icon name="check" size={11} />{/if}
      </span>
      <span class="os-stage-name">{step}</span>
      {#if index === stepIndex}<span class="os-stage-sub">{label}</span>{/if}
    </li>
  {/each}
</ol>
