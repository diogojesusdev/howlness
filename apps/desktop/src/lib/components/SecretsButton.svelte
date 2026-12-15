<script lang="ts">
import Button from '../ui/Button.svelte';
import { currentSecretScope, refreshSecrets, secretsState } from '../secrets.svelte';
import Icon from './Icon.svelte';
import SecretsList from './SecretsList.svelte';

/**
 * The 🔑 button next to the message box: the workspace's secrets, which the user can see and edit here and the
 * agent knows by name only. The value goes straight to the engine, so the agent can use `$NAME` without it ever
 * appearing in the chat; it comes back only when the user asks to see or edit it.
 *
 * The rows themselves are `SecretsList`, the same component Workspace settings → Secrets draws, so the popover and
 * the page can never disagree about what is stored.
 */
let { disabled = false }: { disabled?: boolean } = $props();

let open = $state(false);
let box = $state<HTMLDivElement | undefined>();

// Each workspace has its own secrets: the list (and the count on the button) follows the workspace in view.
const scopeId = $derived(currentSecretScope());
$effect(() => {
  const id = scopeId;
  void refreshSecrets(id).catch(() => {
    // the popover refreshes again when it opens; a failed fetch is not worth a banner
  });
});

// Clicking anywhere else, or Escape, closes the popover.
$effect(() => {
  if (!open) return;
  const click = (event: MouseEvent) => {
    if (box && !box.contains(event.target as Node)) open = false;
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') open = false;
  };
  document.addEventListener('mousedown', click);
  document.addEventListener('keydown', escape);
  return () => {
    document.removeEventListener('mousedown', click);
    document.removeEventListener('keydown', escape);
  };
});

async function toggle() {
  open = !open;
  if (open) await refreshSecrets().catch(() => {});
}
</script>

<div class="ws-secrets" bind:this={box}>
  <Button quiet size="sm" class="ws-secrets-btn" {disabled}
    aria-label="Secrets for the agent" aria-expanded={open}
    title="Give the agent a secret (token, password) without typing it in the chat"
    onclick={() => void toggle()}>
    <Icon name="key-round" size={13} />
    {#if secretsState.list.length > 0}<span class="ws-secrets-count">{secretsState.list.length}</span>{/if}
  </Button>
  {#if open}
    <div class="ws-secrets-pop">
      <div class="ws-secrets-title">Secrets of this workspace</div>
      <p class="ws-faint small">Every session of this workspace can use them. The agent gets the <b>name</b> only; you can
        see and edit the value here. It stays on this computer, never enters the chat, and is hidden if it ever shows up in
        the agent's output.</p>
      <SecretsList {scopeId} compact />
    </div>
  {/if}
</div>
