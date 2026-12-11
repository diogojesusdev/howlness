<script lang="ts">
import Button from '../ui/Button.svelte';
import type { NextEffect, NextStepItem } from '@howlness/protocol';
import { api } from '../api';
import { planStep } from '../nextSteps';
import { startStage } from '../openspec/openspec.svelte';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * "Next steps" under a reply: one button per step the agent proposed. A step is a typed action
 * (packages/protocol/src/next-actions.ts); nothing runs until it is clicked, and the repo-touching ones
 * (commit, push, PR, checks) are sent to the agent as a prompt, so its approvals apply.
 */
let { steps }: { steps: NextStepItem[] } = $props();

let busy = $state<string | null>(null);
let ran = $state<Set<string>>(new Set());

const plans = $derived(steps.map((step) => ({ step, plan: planStep(step) })));

async function perform(step: NextStepItem, effect: NextEffect) {
  switch (effect.type) {
    case 'message':
      await store.sendMessage(effect.text, []);
      return;
    case 'session':
      await store.createSession({
        prompt: effect.prompt,
        title: effect.title ?? step.label,
        ...(effect.model ? { model: effect.model } : {}),
        ...(effect.preset ? { presetId: effect.preset } : {}),
        ...(effect.worktree ? { worktree: true } : {}),
      });
      return;
    case 'stage': {
      const change = effect.change ?? store.session(store.sessionId ?? '')?.openspec?.change;
      if (!change || !store.scopeId) throw new Error('This step needs an OpenSpec change, and this session has none.');
      await startStage(store.scopeId, change, effect.stage);
      return;
    }
    case 'open_session':
      if (!store.session(effect.sessionId)) throw new Error('That session no longer exists.');
      await store.selectSession(effect.sessionId);
      return;
    case 'message_session':
      if (!store.session(effect.sessionId)) throw new Error('That session no longer exists.');
      await api.post(`/api/sessions/${effect.sessionId}/message`, { text: effect.text, attachments: [], quotes: [] });
      store.toast('info', 'Message sent');
      await store.selectSession(effect.sessionId);
      return;
    case 'open_url':
      await openExternal(effect.url);
  }
}

async function run(step: NextStepItem, effect: NextEffect | null) {
  if (!effect || busy !== null) return;
  busy = step.label;
  try {
    await perform(step, effect);
    ran = new Set([...ran, step.label]);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}
</script>

<div class="hl-next" role="group" aria-label="Proposed next steps">
  <span class="hl-next-label">Next steps</span>
  <div class="hl-next-buttons">
    {#each plans as { step, plan } (step.label)}
      <Button class={` ${busy === step.label ? 'is-busy' : ''}`} disabled={busy !== null || !plan.effect} title={plan.problem ?? step.prompt} onclick={() => run(step, plan.effect)}>
        {#if busy === step.label}<Spinner size={11} />{:else if ran.has(step.label)}<Icon name="check" size={13} />{:else}<Icon name={plan.icon} size={13} />{/if}
        {step.label}
      </Button>
    {/each}
  </div>
</div>

<style>
  .hl-next { border: 1px dashed var(--border-strong); padding: 9px 11px; display: grid; gap: 7px; background: #1d1a16; }
  .hl-next-label { font: 10.5px var(--mono); text-transform: uppercase; letter-spacing: .08em; color: var(--faint); }
  .hl-next-buttons { display: flex; gap: 7px; flex-wrap: wrap; }
</style>
