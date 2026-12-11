<script lang="ts">
import Input from '../ui/Input.svelte';
import Button from '../ui/Button.svelte';
import type { FoundSecret } from '../secretDetect';
import { nameFrom } from '../secretDetect';
import { saveSecret } from '../secrets.svelte';
import Icon from './Icon.svelte';

/**
 * Shown under the message box when the text looks like it holds a secret: it
 * offers to store the value by name, so the message that goes to the agent
 * carries `$NAME` instead of the value.
 *
 * The caller keys this on the found value, so a different secret in the box
 * gets a fresh name.
 */
let {
  found,
  onStore,
  onIgnore,
}: {
  found: FoundSecret;
  /** Called with the stored name once the value is saved. */
  onStore: (name: string) => void;
  /** The user says it is not a secret after all. */
  onIgnore: () => void;
} = $props();

let typed = $state<string | null>(null);
const name = $derived(typed ?? found.name);
let busy = $state(false);
let error = $state<string | null>(null);

async function store() {
  if (busy || !name.trim()) return;
  busy = true;
  error = null;
  try {
    await saveSecret(name, found.value);
    onStore(nameFrom(name));
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    busy = false;
  }
}
</script>

<div class="ws-secret-warn" role="alert">
  <span><Icon name="key-round" size={12} /> This looks like a secret. Keep it out of the chat: store it and the agent will use it by name.</span>
  <Input value={name} spellcheck="false" aria-label="Secret name" oninput={(event) => (typed = event.currentTarget.value)} />
  <Button variant="send" disabled={busy || !name.trim()} onclick={() => void store()}>
    {busy ? 'Storing…' : 'Store as secret'}
  </Button>
  <Button variant="ghost" onclick={onIgnore}>It's not a secret</Button>
  {#if error}<div class="banner banner-error">{error}</div>{/if}
</div>
