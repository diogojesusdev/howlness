<script lang="ts">
import Button from '../ui/Button.svelte';
import type { Approval, ApprovalDecision } from '@howlness/protocol';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import FileDiff from './FileDiff.svelte';
import Input from '../ui/Input.svelte';
import { approvalText } from '../approvalText';
import { toolDisplayName } from '../toolText';

let {
  approval,
  root = '',
  onDecide,
  onExplain,
}: {
  approval: Approval;
  /** The session's folder, taken out of the paths the card shows. */
  root?: string;
  onDecide: (decision: ApprovalDecision) => Promise<void> | void;
  /** Sends the user's reason to the session after a Deny; without it the card offers only Deny. */
  onExplain?: (text: string) => Promise<void> | void;
} = $props();

let busy = $state<ApprovalDecision | null>(null);
/** "Deny and say why": the line the reason is typed in. */
let explaining = $state(false);
let why = $state('');
let showDetails = $state(false);

const shown = $derived(approvalText(approval, root));

/** Whether the answer reached the engine; the page says why when it did not, and the card asks again. */
async function decide(decision: ApprovalDecision): Promise<boolean> {
  busy = decision;
  try {
    await onDecide(decision);
    return true;
  } catch {
    return false;
  } finally {
    busy = null;
  }
}

async function denyWithReason() {
  const reason = why.trim();
  if (await decide('deny') && reason) await onExplain?.(`I refused this step (${shown.phrase}): ${reason}`);
}

const resolved = $derived(!!approval.decision);
/** An answered request folds under the tool call; this opens it again to re-read what was asked. */
let open = $state(false);

const answered = $derived(approval.decision === 'deny' ? 'denied'
  : approval.decision === 'allow_once' ? 'allowed once'
  : approval.decision === 'allow_session' ? 'allowed for this session'
  : approval.decision === 'allow_always' ? 'always allowed'
  : 'answered');

const decisions = [
  { id: 'allow_once' as const, label: 'Allow once', icon: 'check' as const, hint: 'Run this call, then ask again next time' },
  { id: 'allow_session' as const, label: 'Allow for this session', icon: 'timer' as const, hint: 'Stop asking for this tool until the session ends' },
  { id: 'allow_always' as const, label: 'Always allow this tool', icon: 'shield-check' as const, hint: 'Never ask for this tool again' },
];
</script>

{#if resolved}
  <div class="hl-approval-done-wrap">
    <button type="button" class="hl-approval-done" class:denied={approval.decision === 'deny'} aria-expanded={open}
      title={open ? 'Hide what was asked' : 'Show what was asked'} onclick={() => (open = !open)}>
      <Icon name={approval.decision === 'deny' ? 'ban' : 'check'} size={11} />
      <span class="hl-approval-done-answer">{answered}</span>
      <span class="hl-approval-done-tool">{approval.toolName}</span>
      <span class="hl-approval-done-more" aria-hidden="true">{open ? '−' : '+'}</span>
    </button>
    {#if open}
      <div class="hl-approval-done-body">
        <div class="hl-approval-done-line">{shown.phrase}</div>
        {#each shown.changes as change (change.path)}<div class="hl-approval-diff"><FileDiff patch={change.patch} path={change.path} /></div>{/each}
        {#if shown.command || shown.details}<div class="hl-approval-done-cmd">{shown.command || shown.details}</div>{/if}
        {#if approval.reason}<div class="hl-approval-done-line">{approval.reason}</div>{/if}
      </div>
    {/if}
  </div>
{:else}
  <div class="hl-approval" role="group" aria-label="Tool approval">
    <div class="hl-ask-tag" style="color: var(--error)"><Icon name="shield-alert" size={13} />Permission needed</div>
    <div class="hl-ask-q">{shown.phrase}</div>
    {#if shown.place}<div class="hl-approval-place">{shown.place}</div>{/if}
    {#each shown.changes as change (change.path)}
      {#if shown.changes.length > 1}<div class="hl-approval-place">{change.path.replace(/\\/g, '/')}</div>{/if}
      <div class="hl-approval-diff"><FileDiff patch={change.patch} path={change.path} /></div>
    {/each}
    {#if shown.unsaid}<div class="hl-ask-context">The agent did not say what it changes.</div>{/if}
    {#if shown.command}<div class="hl-approval-cmd">{shown.command}</div>{/if}
    {#if approval.reason}<div class="hl-ask-context">{approval.reason}</div>{/if}
    <div class="hl-approval-actions">
      {#each decisions as item (item.id)}
        <Button variant={item.id === 'allow_once' ? 'primary' : 'default'} class={busy === item.id ? 'is-busy' : ''} disabled={busy !== null} title={item.hint} onclick={() => decide(item.id)}>
          {#if busy === item.id}<Spinner size={11} />{:else}<Icon name={item.icon} size={13} />{/if}
          {item.label}
        </Button>
      {/each}
      <Button variant="danger" quiet class={`${busy === 'deny' ? 'is-busy' : ''}`} disabled={busy !== null} title="Block this call; the agent gets the reason and tries another way" onclick={() => decide('deny')}>
        {#if busy === 'deny'}<Spinner size={11} />{:else}<Icon name="ban" size={13} />{/if}
        Deny
      </Button>
      {#if onExplain}
        <Button quiet disabled={busy !== null} aria-expanded={explaining} onclick={() => (explaining = !explaining)}>Deny and say why</Button>
      {/if}
    </div>
    {#if explaining}
      <form class="hl-approval-why" onsubmit={(event) => { event.preventDefault(); void denyWithReason(); }}>
        <!-- svelte-ignore a11y_autofocus -->
        <Input bind:value={why} autofocus aria-label="Why you refuse this" placeholder="What should it do instead?" />
        <Button type="submit" variant="danger" disabled={busy !== null || !why.trim()}>Deny and send</Button>
      </form>
    {/if}
    {#if shown.details}
      <button type="button" class="hl-approval-more" aria-expanded={showDetails} onclick={() => (showDetails = !showDetails)}>{showDetails ? 'Hide' : 'Show'} full details</button>
      {#if showDetails}<div class="hl-approval-cmd">{`${toolDisplayName(approval.toolName)}\n${shown.details}`}</div>{/if}
    {/if}
  </div>
{/if}

<style>
  .hl-approval-place { margin-top: -5px; font: var(--type-hint) var(--mono); color: var(--muted); overflow-wrap: anywhere; }
  /* The change is what is being decided: it scrolls in its own box, so the buttons stay in view. */
  .hl-approval-diff { display: flex; min-width: 0; max-height: 260px; }
  .hl-approval .hl-approval-cmd { overflow-wrap: anywhere; }
  .hl-approval-why { display: flex; gap: 7px; align-items: center; min-width: 0; }
  .hl-approval-why > :global(:first-child) { flex: 1; min-width: 0; }
  .hl-approval-more { justify-self: start; padding: 0; border: 0; background: none; color: var(--muted); font: inherit; font-size: var(--type-hint); cursor: pointer; }
  .hl-approval-more:hover { color: var(--text); }
  .hl-approval-more:focus-visible { outline: 1px solid var(--primary); outline-offset: 1px; }
  /* An answered request is history, not a decision: one quiet line under the call, opened on demand. */
  .hl-approval-done-wrap { display: grid; gap: 2px; min-width: 0; }
  .hl-approval-done { display: inline-flex; align-items: center; gap: 5px; justify-self: start; max-width: 100%; padding: 1px 6px 1px 5px;
    border: 1px solid var(--border); background: transparent; color: var(--muted); font: var(--type-micro) var(--mono); line-height: 15px; cursor: pointer; }
  .hl-approval-done:hover { color: var(--text); border-color: var(--border-strong); }
  .hl-approval-done:focus-visible { outline: 1px solid var(--primary); outline-offset: 1px; }
  .hl-approval-done > :global(.hl-ico) { color: var(--ok); flex: none; }
  .hl-approval-done.denied > :global(.hl-ico) { color: var(--error); }
  .hl-approval-done.denied .hl-approval-done-answer { color: var(--error); }
  .hl-approval-done-answer { flex: none; }
  .hl-approval-done-tool { flex: none; padding: 0 4px; border: 1px solid var(--border); color: var(--faint); font-size: var(--type-micro); }
  .hl-approval-done-more { flex: none; color: var(--faint); }
  .hl-approval-done-body { display: grid; gap: 3px; margin-left: 7px; padding: 2px 8px 3px; border-left: 2px solid var(--border); color: var(--muted); font-size: var(--type-hint); min-width: 0; }
  .hl-approval-done-line { overflow-wrap: anywhere; }
  .hl-approval-done-cmd { max-height: 4.6em; overflow: auto; padding: 3px 6px; background: var(--surface-sunken); border: 1px solid var(--border); font: var(--type-micro) var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
</style>

