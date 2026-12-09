<script lang="ts">
import type { ShippedStageInfo } from '@howlness/protocol';
import { store } from '../store.svelte';
import { onOpenSpecChanged } from './openspec.svelte';
import { fetchShippedStages, setShippedStage } from './parity';
import './parity.css';

/**
 * The stages that ship with howlness but run only where the user turns them
 * on (Phase 5.4: SonarQube, which needs Docker). Turning one on adds its
 * button and, for a check, its row in the Checks strip of every change here.
 */
let { scopeId, compact = false }: { scopeId: string; compact?: boolean } = $props();

let stages = $state<ShippedStageInfo[] | null>(null);
let busy = $state<string | null>(null);

async function load(id: string) {
  try {
    const next = await fetchShippedStages(id);
    if (id === scopeId) stages = next;
  } catch {
    if (id === scopeId) stages = null;
  }
}

$effect(() => {
  const id = scopeId;
  void load(id);
  return onOpenSpecChanged(id, () => void load(id), 400);
});

async function toggle(stage: ShippedStageInfo, enabled: boolean) {
  busy = stage.name;
  try {
    stages = await setShippedStage(scopeId, stage.name, enabled);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}
</script>

{#if stages?.length}
  <div class={`os-shipped ${compact ? 'compact' : ''}`} role="group" aria-label="Optional stages">
    {#if !compact}<div class="os-panel-section">Optional stages</div>{/if}
    {#each stages as stage (stage.name)}
      <label class="os-shipped-row" title={stage.replaced ? `${stage.description} Your custom stage "${stage.name}" runs instead.` : stage.description}>
        <input type="checkbox" checked={stage.enabled} disabled={busy !== null || stage.replaced}
          aria-label={`Turn on ${stage.name}`} onchange={(event) => void toggle(stage, event.currentTarget.checked)} />
        <span>{stage.icon ?? ''} {stage.name}{stage.check ? ' check' : ''}</span>
        {#if stage.needs}<span class="os-shipped-needs">needs {stage.needs}</span>{/if}
        {#if stage.replaced}<span class="os-shipped-needs">custom stage runs instead</span>{/if}
      </label>
      {#if !compact}<p class="ws-faint small os-shipped-desc">{stage.description}</p>{/if}
    {/each}
  </div>
{/if}
