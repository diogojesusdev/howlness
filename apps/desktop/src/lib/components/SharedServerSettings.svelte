<script lang="ts">
import Card from '../ui/Card.svelte';
import Field from '../ui/Field.svelte';
import Input from '../ui/Input.svelte';
import Button from '../ui/Button.svelte';
import { sharedConnection } from '../sharedConnection.svelte';
import { desktop } from '../boot';

let { onconnected }: { onconnected: () => void } = $props();
let address = $state('');
let busy = $state(false);
let error = $state('');
$effect(() => { address = sharedConnection.url; });

async function connect(event: SubmitEvent) {
  event.preventDefault();
  busy = true;
  error = '';
  try {
    await sharedConnection.connect(address);
    onconnected();
  } catch (reason) {
    error = reason instanceof Error ? reason.message : String(reason);
  } finally {
    busy = false;
  }
}
</script>

<Card>
  <h2>Shared Howlness server</h2>
  {#if desktop()?.headless}
    <form class="shared-form" onsubmit={connect}>
      <Field label="Server address" hint="Use the HTTPS address of your Howlness server on Tailscale.">
        <Input type="url" bind:value={address} placeholder="https://your-pi.example.ts.net" required />
      </Field>
      {#if error}<p role="alert" class="shared-error">{error}</p>{/if}
      <div><Button variant="primary" icon="plug" type="submit" {busy}>Connect</Button></div>
    </form>
  {:else}
    <p>Open the desktop app to connect to a shared server.</p>
  {/if}
</Card>

<style>
  .shared-form { display: grid; gap: 12px; }
  .shared-error { color: var(--err, var(--error)); margin: 0; }
</style>
