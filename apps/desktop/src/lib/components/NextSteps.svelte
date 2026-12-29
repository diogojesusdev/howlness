<script lang="ts">
import Button from '../ui/Button.svelte';
import LineList from '../ui/LineList.svelte';
import LineRow from '../ui/LineRow.svelte';
import { CAPABILITY_SECTION, type NextEffect, type NextStepItem } from '@howlness/protocol';
import { api } from '../api';
import { applyCapability } from '../capabilityApply';
import { checksOfStage, nextStepsTitle, planSelection, planStep, startNextSession, stepScope, toggleStepSelection } from '../nextSteps';
import { openInternal } from '../openInternal';
import { fetchChange, fetchRepos, openStageDraft, saveManualDeploy, startCheckSession, startNext } from '../openspec/openspec.svelte';
import { clusterLink, fetchEnv } from '../openspec/envApi';
import { openExternal } from '../shell';
import { chatStore } from '../store.svelte';
const store = chatStore();
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * "Next steps" under a reply: one line per step the agent proposed (its name, a hint of what it does, and a tag saying
 * where it runs). The hint is cut to the line; a picked step opens up to its whole hint. A step is a typed action (packages/protocol/src/next-actions.ts); a click only selects it,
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
      await startNextSession(store, effect, step.label);
      return;
    case 'stage': {
      // Code checks run side by side in one Checks session: there is no stage prompt of their own to edit first.
      const checks = checksOfStage(effect);
      if (checks) {
        await startCheckSession(store.scopeId ?? '', changeOf(effect), checks, effect.notes);
        return;
      }
      // A stage prompt is edited before it starts: the composer holds it, nothing is created yet.
      await openStageDraft(store.scopeId ?? '', changeOf(effect), effect.stage, effect.notes);
      return;
    }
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
    case 'relink_services': {
      // Only the cluster links the user already approved: the same call the K8s env row's Link button makes.
      const change = changeOf(effect);
      const scopeId = store.scopeId;
      if (!scopeId) throw new Error('This step needs an OpenSpec workspace.');
      const status = await fetchEnv(scopeId, change);
      const links = status.links.filter((link) => link.type === 'configmap' && !!link.cluster?.approval && !link.cluster.blocked);
      if (!links.length) {
        store.toast('info', 'No approved cluster link to re-link.');
        return;
      }
      let failed = 0;
      for (const link of links) {
        try {
          const result = await clusterLink(scopeId, change, link, { action: 'link', approval: link.cluster!.approval! });
          if (result.config !== 'linked') failed += 1;
        } catch {
          failed += 1;
        }
      }
      const ok = links.length - failed;
      store.toast(failed ? 'warn' : 'info', failed
        ? `Re-linked ${ok} of ${links.length} K8s env link${links.length === 1 ? '' : 's'}: the rest needs a look in the change's K8s env.`
        : `Re-linked ${ok} K8s env link${ok === 1 ? '' : 's'}.`);
      return;
    }
    case 'mark_deployed': {
      const change = changeOf(effect);
      const scopeId = store.scopeId;
      if (!scopeId) throw new Error('This step needs an OpenSpec workspace.');
      const current = await fetchRepos(scopeId, change);
      const row = current.repos.find((item) => item.name === effect.repo || item.repo === effect.repo);
      if (!row?.target) throw new Error(`No repo ${effect.repo} in ${change}.`);
      await saveManualDeploy(scopeId, change, row.target, true);
      store.toast('info', `${row.name} marked as deployed.`);
      return;
    }
    case 'open_session':
      if (!store.session(effect.sessionId)) throw new Error('That session no longer exists.');
      await store.selectSession(effect.sessionId);
      return;
    case 'message_session':
      if (!store.session(effect.sessionId)) throw new Error('That session no longer exists.');
      {
        const since = store.navEpoch;
        await store.api.post(`/api/sessions/${effect.sessionId}/message`, { text: effect.text, attachments: [], quotes: [] });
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

<LineList class="hl-next" label={nextStepsTitle(steps)} ariaLabel="Proposed next steps">
  {#each plans as { step, plan, where } (step.label)}
    {@const on = selected.has(step.label)}
    <LineRow title={step.label} hint={step.hint ?? ''} tag={where} pressed={on} disabled={busy || !plan.effect}
      tip={plan.problem ?? [step.hint, step.prompt].filter(Boolean).join('\n\n')} onclick={() => toggle(step.label)}>
      {#snippet lead()}
        {#if busy && on}<Spinner size={12} />{:else}<Icon name={on || ran.has(step.label) ? 'check' : plan.icon} size={12} />{/if}
      {/snippet}
      {#snippet extra()}
        {#if plan.effect?.type === 'capability'}
          {@const place = CAPABILITY_SECTION[plan.effect.target]}
          <div class="hl-next-more">
            <Button quiet size="sm" onclick={() => store.openSettingsTab(place)}>Open in Settings</Button>
          </div>
        {/if}
      {/snippet}
    </LineRow>
  {/each}
  {#snippet foot()}
    {#if picked.length > 0}
      <div class="hl-next-run">
        <Button variant="primary" size="sm" icon="play" {busy} onclick={runSelected}>Run selected ({picked.length})</Button>
        <Button quiet size="sm" disabled={busy} onclick={() => (selected = new Set())}>Clear</Button>
      </div>
    {/if}
  {/snippet}
</LineList>

<style>
  .hl-next-more { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 10px; padding: 0 6px 3px 24px; }
  .hl-next-run { display: flex; align-items: center; gap: 8px; padding-top: 2px; }
</style>
