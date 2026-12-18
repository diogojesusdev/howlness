<script lang="ts">
import type { OpenSpecSettingsPayload, OpenSpecStageChoice } from '@howlness/protocol';
import { store } from '../store.svelte';
import Spinner from '../components/Spinner.svelte';
import StageSettingsTable from './StageSettingsTable.svelte';
import { fetchScopeSettings, saveScopeStageSettings } from './openspec.svelte';

/** This workspace's model, effort and context per OpenSpec stage; an empty field follows the global setting. */
let { scopeId }: { scopeId: string } = $props();

let data = $state<OpenSpecSettingsPayload | null>(null);
let busy = $state<string | null>(null);
let error = $state<string | null>(null);

/** The prop as a value: a parent that rebuilds the object it reads it from must not re-run the reset below. */
const scopeKey = $derived(scopeId);
$effect(() => {
  const id = scopeKey;
  data = null;
  error = null;
  fetchScopeSettings(id).then((next) => { if (id === scopeId) data = next; }, (err) => { if (id === scopeId) error = err instanceof Error ? err.message : String(err); });
});

async function save(stage: string, choice: OpenSpecStageChoice | null) {
  const id = scopeId;
  const backend = data?.backend ?? store.backend;
  busy = stage;
  try {
    const next = await saveScopeStageSettings(id, { [stage]: choice }, backend);
    if (id === scopeId) data = next;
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
  <p class="ws-faint small">The persona, model, effort and context each OpenSpec stage of this workspace starts with, such as Code review. A field left on "Global" follows the value Settings → Setup → Agentic Backend → OpenSpec stages holds for that stage.</p>
  <StageSettingsTable stages={data.stages} global={data.stageSettings} local={data.scopeStageSettings ?? {}} backend={data.backend ?? store.backend} models={store.models} {busy} onchange={(stage, choice) => void save(stage, choice)} />
{/if}
