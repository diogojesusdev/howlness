<script lang="ts">
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import Icon from '../components/Icon.svelte';

/**
 * Shown instead of the K8S runbook draft while what it needs is missing: the K8S Env stage turned on for this workspace
 * and the Kubernetes MCP server installed. Each missing piece says so, and one button goes to where it is switched on.
 */
let { repo, stageOn, mcpReady, onWorkspace, onApp, onClose }: {
  repo: string;
  stageOn: boolean;
  mcpReady: boolean;
  /** Opens this workspace's settings on the stages. */
  onWorkspace: () => void;
  /** Opens the app's settings on the MCP servers. */
  onApp: () => void;
  onClose: () => void;
} = $props();
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="hl-modal os-dialog" role="dialog" aria-modal="true" aria-label="Set up K8S Env first">
    <header class="hl-modal-head">
      <Icon name="triangle-alert" size={14} />
      <h2>Set up K8S Env first</h2>
      <IconButton icon="x" label="Close" onclick={onClose} />
    </header>
    <div class="hl-modal-body gate">
      <p>The K8S Env runbook of <strong>{repo}</strong> is written by an agent that reads the cluster. It needs:</p>
      <ul>
        <li class:ok={stageOn}><Icon name={stageOn ? 'check' : 'x'} size={12} /> The <strong>Feature env</strong> stage turned on for this workspace</li>
        <li class:ok={mcpReady}><Icon name={mcpReady ? 'check' : 'x'} size={12} /> The <strong>Kubernetes</strong> MCP server installed</li>
      </ul>
      <div class="gate-actions">
        {#if !stageOn}<Button size="sm" onclick={onWorkspace}>Workspace settings</Button>{/if}
        {#if !mcpReady}<Button size="sm" onclick={onApp}>App settings</Button>{/if}
        <Button size="sm" variant="ghost" onclick={onClose}>Not now</Button>
      </div>
    </div>
  </div>
</div>

<style>
  .gate { display: grid; gap: 8px; }
  .gate p, .gate ul { margin: 0; }
  .gate ul { padding: 0; list-style: none; display: grid; gap: 4px; }
  .gate li { display: flex; align-items: center; gap: 6px; color: var(--warn); }
  .gate li.ok { color: var(--ok); }
  .gate-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
</style>
