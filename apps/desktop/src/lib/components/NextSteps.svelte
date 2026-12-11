<script lang="ts">
import Button from '../ui/Button.svelte';
import type { NextEffect, NextStepItem } from '@howlness/protocol';
import { api } from '../api';
import { planSelection, planStep } from '../nextSteps';
import { openInternal } from '../openInternal';
import { fetchChange, startStage } from '../openspec/openspec.svelte';
import { openExternal } from '../shell';
import { store } from '../store.svelte';

/**
 * "Next steps" under a reply: one button per step the agent proposed. A step is a typed action
 * (packages/protocol/src/next-actions.ts); a click only selects it, "Run selected" runs the selection, and the repo-touching ones
 * (commit, push, PR, checks) are sent to the agent as a prompt, so its approvals apply.
 */
let { steps }: { steps: NextStepItem[] } = $props();

let busy = $state(false);
/** Labels of the steps picked so far; a click toggles, "Run selected" executes. */
let selected = $state<Set<string>>(new Set());
let ran = $state<Set<string>>(new Set());

const plans = $derived(steps.map((step) => ({ step, plan: planStep(step) })));
const picked = $derived(steps.filter((step) => selected.has(step.label)));

function toggle(label: string) {
  const next = new Set(selected);
  if (next.has(label)) next.delete(label);
  else next.add(label);
  selected = next;
}

/** The change an OpenSpec effect works on: its own, or the one of this session. */
function changeOf(effect: { change?: string }): string {
  const change = effect.change ?? store.session(store.sessionId ?? '')?.openspec?.change;
  if (!change || !store.scopeId) throw new Error('This step needs an OpenSpec change, and this session has none.');
  return change;
}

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
    case 'stage':
      await startStage(store.scopeId ?? '', changeOf(effect), effect.stage);
      return;
    case 'stage_next': {
      const change = changeOf(effect);
      const detail = await fetchChange(store.scopeId ?? '', change);
      if (!detail.next?.enabled) throw new Error(`No stage is ready to start for ${change} right now.`);
      await startStage(store.scopeId ?? '', change, detail.next.name);
      return;
    }
    case 'open_change':
      openInternal({ kind: 'change', id: changeOf(effect) });
      return;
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

/**
 * Runs the selection. Message-style steps go first, merged into one prompt to this session (it is still the open
 * one); then each other step in order, which may open another session. A failing step is reported and the rest go on.
 */
async function runSelected() {
  if (busy || picked.length === 0) return;
  busy = true;
  const plan = planSelection(picked);
  const done: string[] = [];
  try {
    if (plan.skipped.length) store.toast('warn', `Skipped ${plan.skipped.map((step) => step.label).join(', ')}: not valid any more.`);
    if (plan.message) {
      try {
        await store.sendMessage(plan.message, []);
        done.push(...picked.filter((step) => planStep(step).effect?.type === 'message').map((step) => step.label));
      } catch (error) {
        store.toast('error', error instanceof Error ? error.message : String(error));
      }
    }
    for (const { step, effect } of plan.others) {
      try {
        await perform(step, effect);
        done.push(step.label);
      } catch (error) {
        store.toast('error', `${step.label}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } finally {
    ran = new Set([...ran, ...done]);
    selected = new Set([...selected].filter((label) => !done.includes(label)));
    busy = false;
  }
}
</script>

<div class="hl-next" role="group" aria-label="Proposed next steps">
  <span class="hl-next-label">Next steps · pick one or more</span>
  <div class="hl-next-buttons">
    {#each plans as { step, plan } (step.label)}
      <Button size="sm" icon={selected.has(step.label) || ran.has(step.label) ? 'check' : plan.icon} pressed={selected.has(step.label)}
        busy={busy && selected.has(step.label)} disabled={busy || !plan.effect} title={plan.problem ?? step.prompt} onclick={() => toggle(step.label)}>
        {step.label}
      </Button>
    {/each}
  </div>
  {#if picked.length > 0}
    <div class="hl-next-run">
      <Button variant="primary" icon="play" {busy} onclick={runSelected}>Run selected ({picked.length})</Button>
      <Button variant="ghost" disabled={busy} onclick={() => (selected = new Set())}>Clear</Button>
    </div>
  {/if}
</div>

<style>
  .hl-next { border: 1px dashed var(--border-strong); padding: 9px 11px; display: grid; gap: 7px; background: #1d1a16; }
  .hl-next-label { font: 10.5px var(--mono); text-transform: uppercase; letter-spacing: .08em; color: var(--faint); }
  .hl-next-buttons { display: flex; gap: 7px; flex-wrap: wrap; }
  .hl-next-run { display: flex; align-items: center; gap: 8px; }
</style>
