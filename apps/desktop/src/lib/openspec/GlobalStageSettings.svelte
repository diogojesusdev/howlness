<script lang="ts">
import type { BackendId, ModelInfo, OpenSpecGlobalStageSettings, OpenSpecStageChoice } from '@howlness/protocol';
import { store } from '../store.svelte';
import Spinner from '../components/Spinner.svelte';
import StageSettingsTable from './StageSettingsTable.svelte';
import { fetchGlobalStageSettings, saveGlobalStageSettings } from './openspec.svelte';

/** The global model, effort and context of each OpenSpec stage for one backend: every OpenSpec workspace starts from it. */
let { backend, models }: { backend: BackendId; models: ModelInfo[] } = $props();
let data = $state<OpenSpecGlobalStageSettings | null>(null);
let busy = $state<string | null>(null);
let error = $state<string | null>(null);

$effect(() => {
  const wanted = backend;
  data = null;
  error = null;
  fetchGlobalStageSettings(wanted).then((next) => {
    if (wanted === backend) data = next;
  }, (err) => {
    if (wanted === backend) error = err instanceof Error ? err.message : String(err);
  });
});

async function save(stage: string, choice: OpenSpecStageChoice | null) {
  const wanted = backend;
  busy = stage;
  try {
    const next = await saveGlobalStageSettings({ [stage]: choice }, wanted);
    if (wanted === backend) data = next;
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
  <StageSettingsTable stages={data.stages} global={data.stageSettings} {backend} {models} {busy} onchange={(stage, choice) => void save(stage, choice)} />
{/if}
