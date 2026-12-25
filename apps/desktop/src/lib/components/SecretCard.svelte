<script lang="ts">
import Button from '../ui/Button.svelte';
import Input from '../ui/Input.svelte';
import type { SecretRequest } from '@howlness/protocol';
import { chatStore } from '../store.svelte';
const store = chatStore();
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * A session asks the user for secrets (the ask_user_secret tool): one password field per name the agent
 * asked for. The values go to the engine once and are stored in this workspace's secrets; the agent only
 * ever receives the names, so nothing typed here is kept in the chat, a draft or the thread.
 */
let {
  request,
  onSubmit,
  onDismiss,
}: {
  request: SecretRequest;
  /** Saves what the user typed: the engine stores it and only the names come back. */
  onSubmit: (values: Array<{ name: string; value: string }>) => Promise<void> | void;
  /** Dismiss the request and stop this turn. */
  onDismiss: () => Promise<void> | void;
} = $props();

/** What the user has typed so far, by secret name; kept in this component only, never in a store or draft. */
let values = $state<Record<string, string>>({});
let busy = $state<'save' | 'dismiss' | null>(null);

const answered = $derived(!!request.answeredAt);
const dismissed = $derived(!!request.dismissedAt);
const settled = $derived(answered || dismissed);
const saved = $derived(request.saved ?? []);
const skipped = $derived(request.skipped ?? []);
/** Whether anything can be saved: a typed value, or at least one secret already stored to keep. */
const ready = $derived(request.entries.some((entry) => (values[entry.name] ?? '').trim().length > 0 || !!entry.existingAt));

async function submit() {
  if (busy !== null || !ready) return;
  busy = 'save';
  try {
    await onSubmit(request.entries.map((entry) => ({ name: entry.name, value: values[entry.name] ?? '' })));
    // The card settles from the engine's event; the typed values are cleared the moment they leave.
    values = {};
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

async function dismiss() {
  if (busy !== null) return;
  busy = 'dismiss';
  try {
    await onDismiss();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}
</script>

<div class="hl-ask" class:settled role="group" aria-label="Secret requested by the agent">
  {#if settled}
    <div class="hl-ask-tag">
      <Icon name={answered ? 'circle-check' : 'circle-x'} size={13} />
      {#if answered}
        Saved · {saved.length === 1 ? '1 secret' : `${saved.length} secrets`}
        {#if skipped.length}<span class="ws-faint">· {skipped.length} left empty</span>{/if}
      {:else}
        Dismissed · {request.entries.length === 1 ? '1 secret' : `${request.entries.length} secrets`}
      {/if}
      <span class="ws-faint">· {request.ref}</span>
    </div>
    {#if answered}
      {#each request.entries as entry}
        <div class="hl-ask-context hl-secret-line">
          <Icon name={saved.includes(entry.name) ? 'check' : 'x'} size={12} />
          <code class="hl-secret-name">{entry.name}</code>
          <span class="ws-faint">{saved.includes(entry.name) ? 'in this workspace’s secrets' : 'left empty'}</span>
        </div>
      {/each}
    {:else}
      <div class="hl-ask-context">The turn was stopped before the secrets were saved.</div>
    {/if}
  {:else}
    <div class="hl-ask-tag hl-secret-tag"><Icon name="key-round" size={13} />Secret for you · {request.ref}</div>
    <div class="hl-secret-list">
      {#each request.entries as entry}
        {@const already = !!entry.existingAt}
        <label class="hl-secret-entry" for={`secret-${request.id}-${entry.name}`}>
          <span class="hl-secret-head">
            <code class="hl-secret-name">{entry.name}</code>
            {#if already}<span class="ws-faint hl-secret-saved">already saved</span>{/if}
          </span>
          <span class="hl-ask-context">{entry.description}</span>
          <Input id={`secret-${request.id}-${entry.name}`} type="password" class="hl-secret-input"
            bind:value={values[entry.name]} placeholder={already ? 'Leave empty to keep the saved value' : 'Type the secret…'}
            autocomplete="new-password" spellcheck={false} disabled={busy !== null}
            onkeydown={(event) => {
              if (event.key === 'Enter') { event.preventDefault(); void submit(); }
            }} />
        </label>
      {/each}
    </div>
    <div class="hl-ask-context hl-secret-note">
      Stored on this computer in this workspace’s secrets. The agent only learns the name and can use it as <code>$NAME</code>; the value never enters the chat.
    </div>
    <div class="hl-ask-actions">
      <Button variant="primary" class={busy === 'save' ? 'is-busy' : ''} disabled={busy !== null || !ready}
        title="Store the typed values in this workspace's secrets; the agent only hears the names" onclick={submit}>
        {#if busy === 'save'}<Spinner size={11} />{:else}<Icon name="send" size={13} />{/if}
        {busy === 'save' ? 'Saving…' : 'Save secrets'}
      </Button>
      <Button class={` ${busy === 'dismiss' ? 'is-busy' : ''}`} disabled={busy !== null} title="Dismiss the request and stop this turn" onclick={dismiss}>
        {#if busy === 'dismiss'}<Spinner size={11} />{:else}<Icon name="x" size={12} />{/if}
        Dismiss and stop
      </Button>
    </div>
  {/if}
</div>

<style>
  .hl-secret-tag { color: var(--warn); }
  .hl-secret-list { display: grid; gap: 6px; min-width: 0; }
  .hl-secret-entry { display: grid; gap: 2px; min-width: 0; }
  .hl-secret-head { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
  .hl-secret-name { font-family: var(--mono); font-weight: 600; font-size: inherit; color: var(--text-code); overflow-wrap: anywhere; }
  .hl-secret-saved { font-size: 0.9em; }
  .hl-secret-entry :global(.hl-secret-input) { width: 100%; min-width: 0; }
  .hl-secret-line { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .hl-secret-note { font-size: 0.9em; }
</style>
