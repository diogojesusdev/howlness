<script lang="ts">
import Button from '../ui/Button.svelte';
import { CAPABILITY_SECTION, type NextEffect, type NextStepItem } from '@howlness/protocol';
import { api } from '../api';
import { applyCapability } from '../capabilityApply';
import { nextStepsTitle, planSelection, planStep, stepPreview, stepScope, toggleStepSelection } from '../nextSteps';
import { openInternal } from '../openInternal';
import { fetchChange, openStageDraft, startNext } from '../openspec/openspec.svelte';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * "Next steps" under a reply: one line per step the agent proposed (its name, a hint of what it does, and a tag saying
 * where it runs). The hint is cut to the line; a picked step opens up to its whole hint and what will be sent. A step is a typed action (packages/protocol/src/next-actions.ts); a click only selects it,
 * "Run selected" runs the selection, and the repo-touching ones (commit, push, PR, checks) are sent to the agent as a
 * prompt, so its approvals apply.
 */
let { id = '', steps }: { id?: string; steps: NextStepItem[] } = $props();

let busy = $state(false);
/** Labels of the steps picked so far; a click toggles, "Run selected" executes. */
let selected = $state<Set<string>>(new Set());
let ran = $state<Set<string>>(new Set());

const sessionChange = $derived(store.changeOfSession(store.sessionId) ?? undefined);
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

/** The change an OpenSpec effect works on: its own, or the one of this session. */
function changeOf(effect: { change?: string }): string {
  const change = effect.change ?? store.changeOfSession(store.sessionId);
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
      // A stage prompt is edited before it starts: the composer holds it, nothing is created yet.
      await openStageDraft(store.scopeId ?? '', changeOf(effect), effect.stage);
      return;
    case 'stage_next': {
      const change = changeOf(effect);
      const detail = await fetchChange(store.scopeId ?? '', change);
      if (!detail.next?.enabled) throw new Error(`No stage is ready to start for ${change} right now.`);
      await startNext(store.scopeId ?? '', detail);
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
      {
        const since = store.navEpoch;
        await api.post(`/api/sessions/${effect.sessionId}/message`, { text: effect.text, attachments: [], quotes: [] });
        store.toast('info', 'Message sent');
        await store.selectSession(effect.sessionId, since);
      }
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

<div class="hl-next" role="group" aria-label="Proposed next steps">
  <span class="hl-next-label">{nextStepsTitle(steps)}</span>
  <div class="hl-next-list">
    {#each plans as { step, plan, where, sent } (step.label)}
      {@const on = selected.has(step.label)}
      <div class="hl-next-step" class:on>
        <button type="button" class="hl-next-pick" aria-pressed={on} disabled={busy || !plan.effect}
          title={plan.problem ?? [step.hint, step.prompt].filter(Boolean).join('\n\n')} onclick={() => toggle(step.label)}>
          <span class="hl-next-icon">
            {#if busy && on}<Spinner size={12} />{:else}<Icon name={on || ran.has(step.label) ? 'check' : plan.icon} size={12} />{/if}
          </span>
          <span class="hl-next-text">
            <span class="hl-next-title">{step.label}</span>
            {#if step.hint}<span class="hl-next-hint">{step.hint}</span>{/if}
          </span>
          {#if where}<span class="hl-next-where">{where}</span>{/if}
        </button>
        {#if on && (sent || plan.effect?.type === 'capability')}
          <div class="hl-next-more">
            {#if plan.effect?.type === 'capability'}
              {@const place = CAPABILITY_SECTION[plan.effect.target]}
              <Button variant="ghost" size="sm" onclick={() => store.openCustomize(place)}>Open in Customize</Button>
            {/if}
            {#if sent}
              <details class="hl-next-sent">
                <summary>{plan.effect?.type === 'capability' ? 'Why it was asked' : 'What will be sent'}</summary>
                <div class="hl-next-prompt">{sent}</div>
              </details>
            {/if}
          </div>
        {/if}
      </div>
    {/each}
  </div>
  {#if picked.length > 0}
    <div class="hl-next-run">
      <Button variant="primary" size="sm" icon="play" {busy} onclick={runSelected}>Run selected ({picked.length})</Button>
      <Button variant="ghost" size="sm" disabled={busy} onclick={() => (selected = new Set())}>Clear</Button>
    </div>
  {/if}
</div>

<style>
  /* No frame: a small label and one line per step, so the block costs a few lines of the thread, not a panel. */
  .hl-next { display: grid; gap: 2px; padding: 2px 0 0 7px; border-left: 2px solid var(--border-strong); }
  .hl-next-label { font: 9.5px var(--mono); text-transform: uppercase; letter-spacing: .08em; color: var(--faint); }
  .hl-next-list { display: grid; gap: 1px; }
  .hl-next-step { min-width: 0; border: 1px solid transparent; }
  .hl-next-step.on { border-color: color-mix(in srgb, var(--primary) 55%, transparent); background: color-mix(in srgb, var(--primary) 8%, transparent); }
  .hl-next-pick {
    display: flex; align-items: center; gap: 6px; width: 100%; padding: 2px 6px;
    border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer;
  }
  .hl-next-step.on .hl-next-pick { align-items: flex-start; }
  .hl-next-pick:hover:not(:disabled) { background: color-mix(in srgb, var(--text-bright) 4%, transparent); }
  .hl-next-pick:disabled { opacity: .55; cursor: default; }
  .hl-next-pick:focus-visible, .hl-next-sent > summary:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
  .hl-next-icon { flex: none; display: grid; place-items: center; color: var(--muted); }
  .hl-next-step.on .hl-next-icon { color: var(--accent); margin-top: 2px; }
  /* Name and hint share the line; the hint gives way (and ends in an ellipsis) before the name does. */
  .hl-next-text { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 8px; }
  .hl-next-step.on .hl-next-text { flex-wrap: wrap; gap: 0 8px; }
  .hl-next-title { flex: 0 1 auto; min-width: 0; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; font-weight: 600; line-height: 1.4; }
  .hl-next-hint { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 10.5px; line-height: 1.4; }
  .hl-next-step.on .hl-next-title { max-width: none; white-space: normal; }
  .hl-next-step.on .hl-next-hint { flex: 1 1 100%; white-space: normal; }
  .hl-next-where {
    flex: none; max-width: 30%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    color: var(--faint); font: 9.5px var(--mono);
  }
  .hl-next-more { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 10px; padding: 0 6px 3px 24px; }
  .hl-next-sent { min-width: 0; flex: 1 1 100%; }
  .hl-next-sent > summary {
    display: inline-flex; align-items: center; list-style: none; cursor: pointer;
    color: var(--faint); font: 9.5px var(--mono);
  }
  .hl-next-sent > summary::-webkit-details-marker { display: none; }
  .hl-next-sent > summary::before { content: '▸'; margin-right: 5px; font-size: 10px; }
  .hl-next-sent[open] > summary::before { content: '▾'; }
  .hl-next-sent > summary:hover { color: var(--muted); }
  .hl-next-prompt {
    margin-top: 4px; padding: 6px 8px; border-left: 1px solid var(--border); max-height: 180px; overflow-y: auto;
    color: var(--muted); font-size: 11.5px; line-height: 1.4; white-space: pre-wrap; overflow-wrap: anywhere;
  }
  .hl-next-run { display: flex; align-items: center; gap: 8px; padding-top: 2px; }
</style>
