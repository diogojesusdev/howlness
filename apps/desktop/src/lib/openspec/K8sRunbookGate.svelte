<script lang="ts">
import Dialog from '../ui/Dialog.svelte';
import Button from '../ui/Button.svelte';
import Icon from '../components/Icon.svelte';

/**
 * Shown instead of the K8s runbook draft while what it needs is missing: the K8s env stage turned on (app-wide, in
 * Settings → OpenSpec → Optional stages) and the Kubernetes MCP server installed. Each missing piece says so, and one
 * button goes to where it is switched on.
 */
let { repo, stageOn, mcpReady, onStages, onApp, onClose }: {
  repo: string;
  stageOn: boolean;
  mcpReady: boolean;
  /** Opens the app's OpenSpec settings (Optional stages). */
  onStages: () => void;
  /** Opens the app's settings on the MCP servers. */
  onApp: () => void;
  onClose: () => void;
} = $props();
</script>

<Dialog title="Set up K8s env first" icon="triangle-alert" width={560} bodyClass="gate" onclose={onClose}>
      <p>The K8s env runbook of <strong>{repo}</strong> is written by an agent that reads the cluster. It needs:</p>
      <ul>
        <li class:ok={stageOn}><Icon name={stageOn ? 'check' : 'x'} size={12} /> The <strong>K8s env</strong> stage turned on, in Settings → OpenSpec → Optional stages</li>
        <li class:ok={mcpReady}><Icon name={mcpReady ? 'check' : 'x'} size={12} /> The <strong>Kubernetes</strong> MCP server installed</li>
      </ul>
  {#snippet footer()}
    <Button onclick={onClose}>Not now</Button>
    {#if !mcpReady}<Button onclick={onApp} variant={stageOn ? 'primary' : 'default'}>Open MCP settings</Button>{/if}
    {#if !stageOn}<Button variant="primary" onclick={onStages}>Open settings</Button>{/if}
  {/snippet}
</Dialog>

<style>
  :global(.gate) p, :global(.gate) ul { margin: 0; }
  :global(.gate) ul { padding: 0; list-style: none; display: grid; gap: 4px; }
  :global(.gate) li { display: flex; align-items: center; gap: 6px; color: var(--warn); }
  :global(.gate) li.ok { color: var(--ok); }
</style>
