<script lang="ts">
import Input from '../ui/Input.svelte';
import Button from '../ui/Button.svelte';
import { onMount } from 'svelte';
import type { SecretInfo } from '@howlness/protocol';
import { nameFrom } from '../secretDetect';
import { deleteSecret, refreshSecrets, saveSecret, secretsState } from '../secrets.svelte';
import Icon from './Icon.svelte';

/**
 * The 🔑 button next to the message box: lists the stored names and adds a new
 * secret. The value goes straight to the engine and never comes back, so the
 * agent can use `$NAME` without either of them seeing it in the chat.
 */
let { disabled = false }: { disabled?: boolean } = $props();

let open = $state(false);
let name = $state('');
let value = $state('');
let busy = $state(false);
let error = $state<string | null>(null);
let saved = $state<string | null>(null);
let box = $state<HTMLDivElement | undefined>();

onMount(() => {
  void refreshSecrets().catch(() => {
    // the popover refreshes again when it opens; a failed boot fetch is not worth a banner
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
    await saveSecret(name, value);
    saved = nameFrom(name);
    name = '';
    value = '';
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    busy = false;
  }
}

async function remove(secret: SecretInfo) {
  error = null;
  try {
    await deleteSecret(secret.name);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
}
</script>

<div class="ws-secrets" bind:this={box}>
  <Button size="sm" class="ws-secrets-btn" {disabled}
    aria-label="Secrets for the agent" aria-expanded={open}
    title="Give the agent a secret (token, password) without typing it in the chat"
    onclick={() => void toggle()}>
    <Icon name="key-round" size={13} />
    {#if secretsState.list.length > 0}<span class="ws-secrets-count">{secretsState.list.length}</span>{/if}
  </Button>
  {#if open}
    <form class="ws-secrets-pop" onsubmit={submit} autocomplete="off">
      <div class="ws-secrets-title">Secrets for the agent</div>
      <p class="ws-faint small">The agent gets the <b>name</b> only and uses it in its commands. The value stays on this
        computer, never enters the chat, and is hidden if it ever shows up in the agent's output.</p>
      {#if secretsState.list.length > 0}
        <ul class="ws-secrets-list">
          {#each secretsState.list as secret (secret.name)}
            <li>
              <code>{secret.name}</code>
              <span class="ws-faint small">saved</span>
              <Button size="sm" title={`Delete ${secret.name}`} aria-label={`Delete ${secret.name}`} onclick={() => void remove(secret)}>
                <Icon name="x" size={11} />
              </Button>
            </li>
          {/each}
        </ul>
      {/if}
      <div class="ws-secrets-fields">
        <Input bind:value={name} placeholder="NAME (e.g. TOKEN)" spellcheck="false" autocomplete="off" aria-label="Secret name" />
        <Input type="password" bind:value={value} placeholder="Value (hidden)" autocomplete="new-password" aria-label="Secret value" />
        <Button variant="send" type="submit" disabled={busy || !name.trim() || !value}>{busy ? 'Saving…' : 'Save'}</Button>
      </div>
      {#if saved}
        <div class="ws-faint small">Saved. The agent can now use <code>{`$${saved}`}</code>. Saving the same name again replaces its value.</div>
      {/if}
      {#if error}<div class="banner banner-error">{error}</div>{/if}
    </form>
  {/if}
</div>
