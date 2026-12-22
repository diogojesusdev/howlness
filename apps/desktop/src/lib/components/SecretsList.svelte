<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import { confirmAction } from '../ui/confirm.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import Input from '../ui/Input.svelte';
import { nameFrom } from '../secretDetect';
import { deleteSecret, refreshSecrets, saveSecret, secretValue, secretsState, type ScopedSecret } from '../secrets.svelte';

/**
 * A workspace's secrets: the list, and the fields that add one or replace a value. The one place the app shows and
 * edits them, drawn by the composer's 🔑 popover and by Workspace settings → Secrets, so the two cannot drift.
 *
 * The list holds names; a value is fetched only when the user hits reveal (or edits one), and it goes straight back to
 * the engine: it never enters the chat, a timeline row or the URL.
 */
let { scopeId = null, compact = false }: {
  /** The workspace whose secrets these are; null means the current one (what the composer's 🔑 uses). */
  scopeId?: string | null;
  /** The popover's version: the same rows, with the tighter spacing the popover has room for. */
  compact?: boolean;
} = $props();

let name = $state('');
let value = $state('');
let busy = $state(false);
let error = $state<string | null>(null);
let saved = $state<string | null>(null);
/** Values the user chose to see, by name; cleared when the workspace changes. */
let shown = $state<Record<string, string>>({});
let editing = $state<string | null>(null);

// A different workspace is a different list: nothing that was shown or being edited belongs to it.
$effect(() => {
  const id = scopeId;
  shown = {};
  editing = null;
  saved = null;
  error = null;
  void refreshSecrets(id).catch(() => {
    // Hosts refresh again when they open; a failed fetch is not worth a banner of its own.
  });
});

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
  if (!(await confirmAction({
    title: `Delete ${secret.name}?`,
    body: `${secret.shared ? 'Every workspace' : 'This workspace'} loses it, and its value cannot be brought back: you would have to enter it again.`,
    action: 'Delete secret',
    tone: 'danger',
  }))) return;
  error = null;
  try {
    await deleteSecret(secret.name, scopeId);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
}
</script>

<div class="ws-secrets-body" class:compact>
  {#if secretsState.list.length > 0}
    <ul class="ws-secrets-list">
      {#each secretsState.list as secret (secret.name)}
        <li class:editing={editing === secret.name}>
          <code>{secret.name}</code>
          {#if secret.shared}<span class="ws-faint small" title="Saved before secrets belonged to a workspace: every workspace has it">all workspaces</span>{/if}
          <span class="ws-secret-value" class:shown={shown[secret.name] !== undefined} title={shown[secret.name] ?? undefined}>{shown[secret.name] ?? '••••••••'}</span>
          <IconButton icon="eye" label={shown[secret.name] !== undefined ? `Hide the value of ${secret.name}` : `Show the value of ${secret.name}`} pressed={shown[secret.name] !== undefined} onclick={() => void reveal(secret)} />
          <IconButton action="edit" label={`Edit ${secret.name}`} onclick={() => void edit(secret)} />
          <IconButton action="delete" label={`Delete ${secret.name}`} onclick={() => void remove(secret)} />
        </li>
      {/each}
    </ul>
  {:else}
    <EmptyState line>No secrets yet.</EmptyState>
  {/if}
  <form class="ws-secrets-fields" onsubmit={submit} autocomplete="off">
    <Input bind:value={name} placeholder="NAME (e.g. TOKEN)" spellcheck="false" autocomplete="off" aria-label="Secret name" />
    <Input type={editing ? 'text' : 'password'} bind:value={value} placeholder="Value (hidden)" autocomplete="new-password" aria-label="Secret value" />
    <Button variant="primary" type="submit" {busy} disabled={busy || !name.trim() || !value}>{busy ? 'Saving…' : editing ? 'Update' : 'Save'}</Button>
  </form>
  {#if saved}
    <div class="ws-faint small">Saved. The agent can now use <code>{`$${saved}`}</code>. Saving the same name again replaces its value.</div>
  {/if}
  {#if error}<div class="banner banner-error">{error}</div>{/if}
</div>
