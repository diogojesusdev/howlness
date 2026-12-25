<script lang="ts">
import Card from '../ui/Card.svelte';
import Field from '../ui/Field.svelte';
import Input from '../ui/Input.svelte';
import Button from '../ui/Button.svelte';
import Icon from './Icon.svelte';
import { sharedConnection } from '../sharedConnection.svelte';
import { desktop } from '../boot';

let address = $state('');
$effect(() => { address = sharedConnection.url; });

async function connect(event: SubmitEvent) {
  event.preventDefault();
  try {
    await sharedConnection.connect(address);
  } catch {
    // The card shows sharedConnection.error.
  }
}
</script>

<Card>
  <h2>Shared Howlness server</h2>
  {#if desktop()?.headless}
    {#if sharedConnection.ready}
      <p class="shared-status" role="status">
        <Icon name="plug" size={13} />
        <span>Connected to <strong>{sharedConnection.url}</strong></span>
      </p>
      <p class="shared-note">Its sessions are listed under <strong>Shared server</strong> in the Workspace tab's left panel.</p>
    {/if}
    <form class="shared-form" onsubmit={connect}>
      <Field label="Server address" hint="Use the HTTPS address of your Howlness server on Tailscale.">
        <Input type="url" bind:value={address} placeholder="https://your-pi.example.ts.net" required />
      </Field>
      {#if sharedConnection.error}<p role="alert" class="shared-error">{sharedConnection.error}</p>{/if}
      <div>
        <Button variant="primary" icon="plug" type="submit" busy={sharedConnection.connecting} disabled={sharedConnection.running}>Connect</Button>
      </div>
    </form>
  {:else}
    <p>Open the desktop app to connect to a shared server.</p>
  {/if}
</Card>

<style>
  .shared-form { display: grid; gap: 12px; }
  .shared-status { display: flex; align-items: center; gap: 6px; color: var(--ok); margin: 0 0 4px; }
  .shared-status strong { color: var(--text); font-weight: 600; overflow-wrap: anywhere; }
  .shared-note { color: var(--muted); margin: 0 0 4px; }
  .shared-error { color: var(--error); margin: 0; }
</style>
