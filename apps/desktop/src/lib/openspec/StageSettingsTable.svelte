<script lang="ts">
import Button from '../ui/Button.svelte';
import type { BackendId, ModelInfo, OpenSpecStageChoice, OpenSpecStageSettings, StageInfo } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import StageChoiceCells from './StageChoiceCells.svelte';

/**
 * The persona, model, effort and context of each stage of one workspace: a field left on "Global" keeps the value the
 * app-wide stage settings hold (Settings → OpenSpec), and "Use global" drops the workspace's choice for a stage.
 */
let { stages, global, local, backend, models, busy = null, onchange }: {
  stages: StageInfo[];
  global: OpenSpecStageSettings;
  local: OpenSpecStageSettings;
  /** The backend whose picks and catalogue this table shows. */
  backend: BackendId;
  /** The allowed models of `backend`. */
  models: ModelInfo[];
  /** The stage whose save is running. */
  busy?: string | null;
  /** A stage's new choice, or null when it follows the global choice again. */
  onchange: (stage: string, choice: OpenSpecStageChoice | null) => void;
} = $props();
</script>

<div class="sst" role="table" aria-label="Stage settings of this workspace">
  <div class="sst-row sst-head" role="row">
    <span role="columnheader">Stage</span><span role="columnheader">Persona</span><span role="columnheader">Model</span><span role="columnheader">Effort</span><span role="columnheader">Context</span><span></span>
  </div>
  {#each stages as stage (stage.name)}
    <div class="sst-row" role="row">
      <span class="sst-name" role="cell">{stage.name}{#if busy === stage.name} <Spinner size={10} />{/if}</span>
      <StageChoiceCells {stage} {global} {local} {backend} {models} cells {onchange} />
      <span role="cell">
        {#if Object.keys(local[stage.name] ?? {}).length}
          <Button size="sm" title="Follow the global setting again" onclick={() => onchange(stage.name, null)}><Icon name="undo" size={11} />Use global</Button>
        {/if}
      </span>
    </div>
  {/each}
</div>

<style>
  .sst { display: grid; gap: 6px; min-width: 0; }
  .sst-row { display: grid; grid-template-columns: minmax(110px, 1.1fr) repeat(4, minmax(110px, 1fr)) 96px; gap: 8px; align-items: center; min-width: 0; }
  .sst-head { font-size: var(--type-hint); color: var(--muted); }
  .sst-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
