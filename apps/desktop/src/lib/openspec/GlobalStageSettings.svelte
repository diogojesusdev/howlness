<script lang="ts">
import type { OpenSpecGlobalStageSettings, OpenSpecStageChoice } from '@howlness/protocol';
import { store } from '../store.svelte';
import Spinner from '../components/Spinner.svelte';
import StageSettingsTable from './StageSettingsTable.svelte';
import { fetchGlobalStageSettings, saveGlobalStageSettings } from './openspec.svelte';

/** The global model, effort and context of each OpenSpec stage: every OpenSpec workspace starts from it. */
let data = $state<OpenSpecGlobalStageSettings | null>(null);
let busy = $state<string | null>(null);
let error = $state<string | null>(null);

$effect(() => {
  fetchGlobalStageSettings().then((next) => (data = next), (err) => (error = err instanceof Error ? err.message : String(err)));
});

async function save(stage: string, choice: OpenSpecStageChoice | null) {
  busy = stage;
  try {
    data = await saveGlobalStageSettings({ [stage]: choice });
  } catch (err) {
    store.toast('error', err instanceof Error ? err.message : String(err));
  } finally {
    busy = null;
  }
}
</script>

{#if error}
  <p class="ws-faint small" role="alert">{error}</p>
{:else if !data}
  <p class="ws-faint small"><Spinner size={11} /> Loading…</p>
{:else}
  <p class="ws-faint small">Chosen per stage for every OpenSpec workspace; a workspace can change them in Workspace settings. Each select shows what the stage starts on today: its own persona, its tier's model and effort, and the default context size.</p>
  <StageSettingsTable stages={data.stages} global={data.stageSettings} {busy} onchange={(stage, choice) => void save(stage, choice)} />
{/if}
