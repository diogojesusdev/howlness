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

const decisions = [
  { id: 'allow_once' as const, label: 'Allow once', icon: 'check' as const, hint: 'Run this call, then ask again next time' },
  { id: 'allow_session' as const, label: 'Allow for this session', icon: 'timer' as const, hint: 'Stop asking for this tool until the session ends' },
  { id: 'allow_always' as const, label: 'Always allow this tool', icon: 'shield-check' as const, hint: 'Never ask for this tool again' },
];
</script>

<div class="hl-approval" role="group" aria-label="Tool approval">
  <div class="hl-ask-tag" style="color: var(--error)"><Icon name="shield-alert" size={13} />Tool permission · {approval.toolName}</div>
  <div class="hl-ask-q">{approval.title || 'The agent wants to run a tool'}</div>
  {#if preview}<div class="hl-approval-cmd">{preview}</div>{/if}
  {#if approval.reason}<div class="hl-ask-context">{approval.reason}</div>{/if}

  {#if resolved}
    <div class="hl-ask-context">
      {#if approval.decision === 'deny'}<Icon name="ban" size={13} />{:else}<Icon name="check" size={13} />{/if}
      Decision: <strong>{approval.decision}</strong>
    </div>
  {:else}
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
  {/if}
</div>
