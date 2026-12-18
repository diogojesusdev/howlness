<script lang="ts">
import Button from '../ui/Button.svelte';
import Select from '../ui/Select.svelte';
import { storeActionLabel, storeChoiceDisabled } from './versionInfo';
import type { VersionCheck } from './versionCheck.svelte';

/**
 * Picking any OpenSpec version and switching the folder's OpenSpec resources to it: the whole npm version list (no
 * cut, so older versions can be picked too; the dropdown filters itself when it is long), the newest and the current
 * one marked, and the update that version's own `openspec update` runs through npx once confirmed. Shared by the
 * settings popover and the Validate tab's checker.
 */
let { vc }: { vc: VersionCheck } = $props();
</script>

<div class="os-version-section">
  <span class="os-version-label">Update this folder's OpenSpec resources to</span>
  {#if vc.options.length > 0}
    <div class="os-version-pick">
      <div class="os-version-select">
        <Select options={vc.options} value={vc.choice} onchange={(next) => (vc.picked = next)} disabled={vc.busy !== null} ariaLabel="OpenSpec version for this folder's resources" />
      </div>
      <Button variant="primary" busy={vc.busy === 'store'} disabled={vc.busy !== null || vc.confirm === 'store' || storeChoiceDisabled(vc.choice, vc.storeVersion, vc.versions?.store.minimum === true)} onclick={() => (vc.confirm = 'store')}>{storeActionLabel(vc.choice, vc.storeVersion)}</Button>
    </div>
    {#if vc.confirm === 'store'}
      <div class="os-version-step small warn">
        <span>This rewrites the OpenSpec skill files of this folder with v{vc.choice}.</span>
        <span class="os-version-actions">
          <Button variant="primary" onclick={() => void vc.updateStore()}>Rewrite skills</Button>
          <Button variant="ghost" onclick={() => (vc.confirm = null)}>Cancel</Button>
        </span>
      </div>
    {:else}
      <p class="os-version-hint">Runs that version's <code>openspec update</code> through npx, so your installed CLI stays as it is. Review and commit the changed files.</p>
    {/if}
  {:else}
    <p class="os-version-hint">Check for updates to list the versions you can choose from.</p>
  {/if}
</div>
