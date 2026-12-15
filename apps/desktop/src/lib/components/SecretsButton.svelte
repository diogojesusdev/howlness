<script lang="ts">
import Input from '../ui/Input.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import { nameFrom } from '../secretDetect';
import { currentSecretScope, deleteSecret, refreshSecrets, saveSecret, secretValue, secretsState, type ScopedSecret } from '../secrets.svelte';
import Icon from './Icon.svelte';

/**
 * The 🔑 button next to the message box: the workspace's secrets, which the user can see and edit here and the
 * agent knows by name only. The value goes straight to the engine, so the agent can use `$NAME` without it ever
 * appearing in the chat; it comes back only when the user asks to see or edit it.
 */
let { disabled = false }: { disabled?: boolean } = $props();

let open = $state(false);
let name = $state('');
let value = $state('');
let busy = $state(false);
let error = $state<string | null>(null);
let saved = $state<string | null>(null);
let box = $state<HTMLDivElement | undefined>();

/** Values the user chose to see, by name; cleared when the popover closes or the workspace changes. */
let shown = $state<Record<string, string>>({});
let editing = $state<string | null>(null);

// Each workspace has its own secrets: the list (and the count on the button) follows the workspace in view.
const scopeId = $derived(currentSecretScope());
$effect(() => {
  const id = scopeId;
  shown = {};
  editing = null;
  void refreshSecrets(id).catch(() => {
    // the popover refreshes again when it opens; a failed fetch is not worth a banner
  });
});
$effect(() => {
  if (!open) { shown = {}; editing = null; }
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
  saved = null;
  error = null;
  if (open) await refreshSecrets().catch(() => {});
}

async function submit(event: SubmitEvent) {
  event.preventDefault();
  if (busy || !name.trim() || !value) return;
  busy = true;
  error = null;
  try {
    await saveSecret(name, value, scopeId);
    saved = nameFrom(name);
    if (shown[saved] !== undefined) shown = { ...shown, [saved]: value };
    name = '';
    value = '';
    editing = null;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    busy = false;
  }
}

async function reveal(secret: ScopedSecret) {
  error = null;
  if (shown[secret.name] !== undefined) {
    const { [secret.name]: _hidden, ...rest } = shown;
    shown = rest;
    return;
  }
  try {
    shown = { ...shown, [secret.name]: await secretValue(secret.name, scopeId) };
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
}

/** Puts the name and its current value in the fields: saving the same name replaces the value. */
async function edit(secret: ScopedSecret) {
  error = null;
  saved = null;
  try {
    value = shown[secret.name] ?? await secretValue(secret.name, scopeId);
    name = secret.name;
    editing = secret.name;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
}

async function remove(secret: ScopedSecret) {
  error = null;
  try {
    await deleteSecret(secret.name, scopeId);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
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
    <form class="ws-secrets-pop" onsubmit={submit} autocomplete="off">
      <div class="ws-secrets-title">Secrets of this workspace</div>
      <p class="ws-faint small">Every session of this workspace can use them. The agent gets the <b>name</b> only; you can
        see and edit the value here. It stays on this computer, never enters the chat, and is hidden if it ever shows up in
        the agent's output.</p>
      {#if secretsState.list.length > 0}
        <ul class="ws-secrets-list">
          {#each secretsState.list as secret (secret.name)}
            <li class:editing={editing === secret.name}>
              <code>{secret.name}</code>
              {#if secret.shared}<span class="ws-faint small" title="Saved before secrets belonged to a workspace: every workspace has it">all workspaces</span>{/if}
              <span class="ws-secret-value" class:shown={shown[secret.name] !== undefined} title={shown[secret.name] ?? undefined}>{shown[secret.name] ?? '••••••••'}</span>
              <IconButton icon="eye" label={shown[secret.name] !== undefined ? `Hide the value of ${secret.name}` : `Show the value of ${secret.name}`} pressed={shown[secret.name] !== undefined} onclick={() => void reveal(secret)} />
              <IconButton icon="pencil" label={`Edit ${secret.name}`} onclick={() => void edit(secret)} />
              <IconButton icon="x" label={`Delete ${secret.name}`} onclick={() => void remove(secret)} />
            </li>
          {/each}
        </ul>
      {/if}
      <div class="ws-secrets-fields">
        <Input bind:value={name} placeholder="NAME (e.g. TOKEN)" spellcheck="false" autocomplete="off" aria-label="Secret name" />
        <Input type={editing ? 'text' : 'password'} bind:value={value} placeholder="Value (hidden)" autocomplete="new-password" aria-label="Secret value" />
        <Button variant="send" type="submit" disabled={busy || !name.trim() || !value}>{busy ? 'Saving…' : editing ? 'Update' : 'Save'}</Button>
      </div>
      {#if saved}
        <div class="ws-faint small">Saved. The agent can now use <code>{`$${saved}`}</code>. Saving the same name again replaces its value.</div>
      {/if}
      {#if error}<div class="banner banner-error">{error}</div>{/if}
    </form>
  {/if}
</div>
