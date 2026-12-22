<script lang="ts">
/** What one workspace does differently from Settings: its own switches, OpenSpec models and secrets. */
import StoreVersion from '../openspec/StoreVersion.svelte';
import WorkspaceStageSettings from '../openspec/WorkspaceStageSettings.svelte';
import Card from '../ui/Card.svelte';
import { changedIn, isResourceSection, workspaceSettings } from '../settingsNav';
import { store } from '../store.svelte';
import ScopeCapabilities from './ScopeCapabilities.svelte';
import SettingsLayout from './SettingsLayout.svelte';
import WorkspaceSecrets from './WorkspaceSecrets.svelte';

let { scopeId, onavailable }: { scopeId: string; onavailable?: (available: boolean) => void } = $props();

const scope = $derived(store.scope(scopeId));
const openspec = $derived(!!scope?.openspec);
/** A folder without OpenSpec has no stages section, so it never lands on one. */
const section = $derived(!openspec && store.scopeSettingsSub === 'stages' ? 'skills' : store.scopeSettingsSub);
const caps = $derived(store.scopeCapabilitiesFor === scopeId ? store.scopeCapabilities : null);

$effect(() => { if (scopeId) void store.loadScopeCapabilities(scopeId); });
</script>

<SettingsLayout level="workspace" groups={workspaceSettings(openspec)} {section} onpick={(id) => (store.scopeSettingsSub = id)}
  changed={(id) => changedIn(caps, id, store.backend === 'copilot')}>
  {#if section === 'stages'}
    <Card as="section" icon="workflow" title="OpenSpec" aria-label="OpenSpec stages of this workspace">
      {#snippet actions()}
        <span class="grow"></span>
        <StoreVersion {scopeId} align="right" {onavailable} />
      {/snippet}
      <WorkspaceStageSettings {scopeId} />
    </Card>
  {:else if section === 'secrets'}
    <WorkspaceSecrets {scopeId} />
  {:else if isResourceSection(section)}
    <ScopeCapabilities {scopeId} {section} />
  {/if}
</SettingsLayout>
