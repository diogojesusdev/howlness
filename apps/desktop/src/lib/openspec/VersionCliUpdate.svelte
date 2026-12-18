<script lang="ts">
import Button from '../ui/Button.svelte';
import type { VersionCheck } from './versionCheck.svelte';

/**
 * The CLI update row: when the CLI is behind, the command it names itself, run only after a confirm; when the app may
 * not run that command, the command to run by hand. Shared by the settings popover and the Validate tab's checker.
 */
let { vc }: { vc: VersionCheck } = $props();
</script>

{#if vc.check?.cli.updateAvailable && vc.cliVersion}
  <div class="os-version-step small">
    {#if !vc.check.cli.canUpdate}
      <span class="ws-faint">Update the CLI yourself: <code>{vc.check.cli.command ?? 'see the OpenSpec docs'}</code></span>
    {:else if vc.confirm === 'cli'}
      <span>Run <code>{vc.check.cli.command}</code>?</span>
      <span class="os-version-actions">
        <Button size="sm" onclick={() => void vc.updateCli()}>Update the CLI</Button>
        <Button size="sm" variant="ghost" onclick={() => (vc.confirm = null)}>Cancel</Button>
      </span>
    {:else}
      <Button size="sm" busy={vc.busy === 'cli'} disabled={vc.busy !== null} onclick={() => (vc.confirm = 'cli')}>Update the CLI to {vc.check.cli.latest}</Button>
    {/if}
  </div>
{/if}
