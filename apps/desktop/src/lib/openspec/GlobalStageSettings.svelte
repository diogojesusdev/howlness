<script lang="ts">
import Loading from '../ui/Loading.svelte';
import type { BackendId, ModelInfo } from '@howlness/protocol';
import StageSettingsTable from './StageSettingsTable.svelte';
import { stageChoices } from './stageChoices.svelte';

/** The global persona, model, effort and context of each OpenSpec stage for one backend: every OpenSpec workspace starts from it. */
let { backend, models }: { backend: BackendId; models: ModelInfo[] } = $props();

$effect(() => {
  void stageChoices.load(backend);
});
</script>

{#if stageChoices.error}
  <p class="ws-faint small" role="alert">{stageChoices.error}</p>
{:else if !stageChoices.data}
  <Loading what="the settings" />
{:else}
  <p class="ws-faint small">Chosen per stage for every OpenSpec workspace; a workspace can change them in Workspace settings. Each select shows what the stage starts on today: its own persona, its tier's model and effort, and the default context size.</p>
  <StageSettingsTable stages={stageChoices.data.stages} global={stageChoices.data.stageSettings} {backend} {models} busy={stageChoices.busy} onchange={(stage, choice) => void stageChoices.save(stage, choice)} />
{/if}
