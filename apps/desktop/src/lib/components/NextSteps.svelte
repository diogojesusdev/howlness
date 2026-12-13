<script module lang="ts">
  /** Blocks the user dismissed, by timeline item id: a re-created block of the same turn stays hidden. */
  const dismissedBlocks = new Set<string>();
</script>

<script lang="ts">
import Button from '../ui/Button.svelte';
import { CAPABILITY_SECTION, type NextEffect, type NextStepItem } from '@howlness/protocol';
import { api } from '../api';
import { applyCapability } from '../capabilityApply';
import { nextStepsTitle, planSelection, planStep, stepPreview, stepScope, toggleStepSelection } from '../nextSteps';
import { openInternal } from '../openInternal';
import { fetchChange, startStage } from '../openspec/openspec.svelte';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * "Next steps" under a reply: one row per step the agent proposed, with a hint saying what it does and a tag
 * saying where it runs. A step is a typed action (packages/protocol/src/next-actions.ts); a click only selects it,
 * "Run selected" runs the selection, and the repo-touching ones (commit, push, PR, checks) are sent to the agent as a
 * prompt, so its approvals apply.
 */
let { id = '', steps }: { id?: string; steps: NextStepItem[] } = $props();

let busy = $state(false);
/** Labels of the steps picked so far; a click toggles, "Run selected" executes. */
let selected = $state<Set<string>>(new Set());
let ran = $state<Set<string>>(new Set());
/** Dismiss hides this block for its turn: the id remembers that across a re-render of the same turn. */
let dismissedHere = $state(false);
const hidden = $derived(dismissedHere || (!!id && dismissedBlocks.has(id)));

const sessionChange = $derived(store.session(store.sessionId ?? '')?.openspec?.change);
const plans = $derived(steps.map((step) => {
  const plan = planStep(step);
  return {
    step,
    plan,
    where: plan.effect ? stepScope(plan.effect, sessionChange) : '',
    sent: stepPreview(step, plan.effect),
  };
}));
const picked = $derived(steps.filter((step) => selected.has(step.label)));

function toggle(label: string) {
  selected = toggleStepSelection(steps, selected, label);
}

function dismiss() {
  dismissedHere = true;
  if (id) dismissedBlocks.add(id);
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
      return;
    case 'capability': {
      // The user's click is the approval. The agent hears what was done, as a message from the user.
      const told = await applyCapability(effect);
      store.toast('info', told.split('. ')[0] ?? told);
      await store.sendMessage(told, []);
    }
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

{#if !hidden}
<div class="hl-next" role="group" aria-label="Proposed next steps">
  <div class="hl-next-head">
    <span class="hl-next-label">{nextStepsTitle(steps)}</span>
    <Button variant="ghost" onclick={dismiss}>Dismiss</Button>
  </div>
  <div class="hl-next-list">
    {#each plans as { step, plan, where, sent } (step.label)}
      <div class="hl-next-step" class:on={selected.has(step.label)}>
        <button type="button" class="hl-next-pick" aria-pressed={selected.has(step.label)} disabled={busy || !plan.effect}
          title={plan.problem ?? step.prompt} onclick={() => toggle(step.label)}>
          <span class="hl-next-icon">
            {#if busy && selected.has(step.label)}<Spinner size={12} />{:else}<Icon name={selected.has(step.label) || ran.has(step.label) ? 'check' : plan.icon} size={14} />{/if}
          </span>
          <span class="hl-next-text">
            <span class="hl-next-title">{step.label}</span>
            {#if step.hint}<span class="hl-next-hint">{step.hint}</span>{/if}
          </span>
          {#if where}<span class="hl-next-where">{where}</span>{/if}
        </button>
        {#if plan.effect?.type === 'capability'}
          {@const place = CAPABILITY_SECTION[plan.effect.target]}
          <div class="hl-next-place">
            <Button variant="ghost" size="sm" onclick={() => store.openCustomize(place)}>Open in Customize</Button>
          </div>
        {/if}
        {#if sent}
          <details class="hl-next-sent">
            <summary>{plan.effect?.type === 'capability' ? 'Why it was asked' : 'What will be sent'}</summary>
            <div class="hl-next-prompt">{sent}</div>
          </details>
        {/if}
      </div>
    {/each}
  </div>
  {#if picked.length > 0}
    <div class="hl-next-run">
      <Button variant="primary" icon="play" {busy} onclick={runSelected}>Run selected ({picked.length})</Button>
      <Button variant="ghost" disabled={busy} onclick={() => (selected = new Set())}>Clear</Button>
    </div>
  {/if}
</div>
{/if}

<style>
  .hl-next { border: 1px dashed var(--border-strong); padding: 5px 7px 6px; display: grid; gap: 4px; background: #1d1a16; }
  .hl-next-head { display: flex; align-items: center; gap: 8px; min-height: 22px; }
  .hl-next-label { flex: 1; font: 10.5px var(--mono); text-transform: uppercase; letter-spacing: .08em; color: var(--faint); }
  /* Side by side when the thread is wide enough for two or more readable cards, one column when it is not. */
  .hl-next-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 4px; align-items: start; }
  .hl-next-step { min-width: 0; border: 1px solid var(--border); background: rgba(240, 228, 212, 0.02); }
  .hl-next-step.on { border-color: rgba(217, 164, 65, 0.55); background: rgba(217, 164, 65, 0.08); }
  .hl-next-pick {
    display: flex; align-items: flex-start; gap: 7px; width: 100%; padding: 4px 8px 2px;
    border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer;
  }
  .hl-next-pick:hover:not(:disabled) { background: rgba(240, 228, 212, 0.04); }
  .hl-next-pick:disabled { opacity: .55; cursor: default; }
  .hl-next-pick:focus-visible, .hl-next-sent > summary:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
  .hl-next-icon { flex: none; display: grid; place-items: center; margin-top: 1px; color: var(--muted); }
  .hl-next-step.on .hl-next-icon { color: var(--accent); }
  .hl-next-text { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .hl-next-title { font-size: 12.5px; font-weight: 600; }
  .hl-next-hint { color: var(--muted); font-size: 11.5px; line-height: 1.35; }
  .hl-next-where {
    flex: none; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    padding-top: 1px; color: var(--faint); font: 10.5px var(--mono);
  }
  .hl-next-place { padding: 0 8px 2px 29px; }
  .hl-next-sent { padding: 0 8px 3px 29px; }
  .hl-next-sent > summary {
    display: inline-flex; align-items: center; list-style: none; cursor: pointer;
    color: var(--faint); font: 10.5px var(--mono);
  }
  .hl-next-sent > summary::-webkit-details-marker { display: none; }
  .hl-next-sent > summary::before { content: '▸'; margin-right: 5px; font-size: 10px; }
  .hl-next-sent[open] > summary::before { content: '▾'; }
  .hl-next-sent > summary:hover { color: var(--muted); }
  .hl-next-prompt {
    margin-top: 4px; padding: 6px 8px; border-left: 1px solid var(--border); max-height: 180px; overflow-y: auto;
    color: var(--muted); font-size: 11.5px; line-height: 1.4; white-space: pre-wrap; overflow-wrap: anywhere;
  }
  .hl-next-run { display: flex; align-items: center; gap: 8px; }
</style>
