<script lang="ts">
import Button from '../ui/Button.svelte';
import type { Approval, ApprovalDecision } from '@howlness/protocol';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let {
  approval,
  onDecide,
}: {
  approval: Approval;
  onDecide: (decision: ApprovalDecision) => Promise<void> | void;
} = $props();

let busy = $state<ApprovalDecision | null>(null);

const preview = $derived.by(() => {
  const args = approval.args as Record<string, unknown> | null;
  if (!args) return '';
  if (typeof args.command === 'string') return args.command;
  if (typeof args.path === 'string') return args.path;
  try {
    return JSON.stringify(args, null, 2).slice(0, 1400);
  } catch {
    return String(args);
  }
});

async function decide(decision: ApprovalDecision) {
  busy = decision;
  try {
    await onDecide(decision);
  } finally {
    busy = null;
  }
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
        {#if approval.title}<div class="hl-approval-done-line">{approval.title}</div>{/if}
        {#if preview}<div class="hl-approval-done-cmd">{preview}</div>{/if}
        {#if approval.reason}<div class="hl-approval-done-line">{approval.reason}</div>{/if}
      </div>
    {/if}
  </div>
{:else}
  <div class="hl-approval" role="group" aria-label="Tool approval">
    <div class="hl-ask-tag" style="color: var(--error)"><Icon name="shield-alert" size={13} />Tool permission · {approval.toolName}</div>
    <div class="hl-ask-q">{approval.title || 'The agent wants to run a tool'}</div>
    {#if preview}<div class="hl-approval-cmd">{preview}</div>{/if}
    {#if approval.reason}<div class="hl-ask-context">{approval.reason}</div>{/if}
    <div class="hl-approval-actions">
      {#each decisions as item (item.id)}
        <Button class={` ${item.id === 'allow_once' ? 'ws-btn-amber' : ''} ${busy === item.id ? 'is-busy' : ''}`} disabled={busy !== null} title={item.hint} onclick={() => decide(item.id)}>
          {#if busy === item.id}<Spinner size={11} />{:else}<Icon name={item.icon} size={13} />{/if}
          {item.label}
        </Button>
      {/each}
      <Button variant="danger" size="md" class={` ${busy === 'deny' ? 'is-busy' : ''}`} disabled={busy !== null} title="Block this call; the agent gets the reason and tries another way" onclick={() => decide('deny')}>
        {#if busy === 'deny'}<Spinner size={11} />{:else}<Icon name="ban" size={13} />{/if}
        Deny
      </Button>
    </div>
  </div>
{/if}

<style>
  /* An answered request is history, not a decision: one quiet line under the call, opened on demand. */
  .hl-approval-done-wrap { display: grid; gap: 2px; min-width: 0; }
  .hl-approval-done { display: inline-flex; align-items: center; gap: 5px; justify-self: start; max-width: 100%; padding: 1px 6px 1px 5px;
    border: 1px solid var(--border); background: transparent; color: var(--muted); font: 10.5px var(--mono); line-height: 15px; cursor: pointer; }
  .hl-approval-done:hover { color: var(--text); border-color: var(--border-strong); }
  .hl-approval-done:focus-visible { outline: 1px solid var(--primary); outline-offset: 1px; }
  .hl-approval-done > :global(.hl-ico) { color: var(--ok); flex: none; }
  .hl-approval-done.denied > :global(.hl-ico) { color: var(--error); }
  .hl-approval-done.denied .hl-approval-done-answer { color: var(--error); }
  .hl-approval-done-answer { flex: none; }
  .hl-approval-done-tool { flex: none; padding: 0 4px; border: 1px solid var(--border); color: var(--faint); text-transform: uppercase; font-size: 9.5px; letter-spacing: .04em; }
  .hl-approval-done-more { flex: none; color: var(--faint); }
  .hl-approval-done-body { display: grid; gap: 3px; margin-left: 7px; padding: 2px 8px 3px; border-left: 2px solid var(--border); color: var(--muted); font-size: 11px; min-width: 0; }
  .hl-approval-done-line { overflow-wrap: anywhere; }
  .hl-approval-done-cmd { max-height: 4.6em; overflow: auto; padding: 3px 6px; background: var(--surface-sunken); border: 1px solid var(--border); font: 10.5px var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
</style>

