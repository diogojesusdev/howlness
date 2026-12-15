<script lang="ts">
import Select from '../ui/Select.svelte';
import Button from '../ui/Button.svelte';
import type { OpenSpecStageChoice, OpenSpecStageSettings, StageInfo } from '@howlness/protocol';
import { shortModel } from '../format';
import { contextSelectFields, contextSelectName, contextSelectValue, contextSelectValues } from './stageContext';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';

/**
 * The agent, model, effort and context of each OpenSpec stage. Global (`local` unset): what every
 * OpenSpec workspace uses. Workspace (`local` set): what this workspace changes; a field it leaves
 * empty follows the global choice, and then the stage's tier default.
 */
let { stages, global, local, busy = null, onchange }: {
  stages: StageInfo[];
  global: OpenSpecStageSettings;
  local?: OpenSpecStageSettings;
  /** The stage whose save is running. */
  busy?: string | null;
  /** A stage's new choice, or null when nothing is chosen for it any more. */
  onchange: (stage: string, choice: OpenSpecStageChoice | null) => void;
} = $props();

const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const workspace = $derived(local !== undefined);
const copilot = $derived(store.backend === 'copilot');
const own = (stage: string): OpenSpecStageChoice => (workspace ? local?.[stage] : global[stage]) ?? {};
const inherited = (stage: string): OpenSpecStageChoice => (workspace ? global[stage] : undefined) ?? {};
const inheritLabel = (shown: string | undefined) => (shown ? `${workspace ? 'Global' : 'Default'}: ${shown}` : workspace ? 'Global setting' : 'Tier default');

const modelValue = (item: { provider: string; id: string }) => `${item.provider}/${item.id}`;
const modelOptions = (stage: string) => {
  const current = own(stage).model;
  const fromGlobal = inherited(stage).model;
  return [
    { value: '', label: inheritLabel(fromGlobal ? shortModel(fromGlobal) : undefined) },
    ...store.models.map((item) => ({ value: modelValue(item), label: shortModel(item.id) })),
    ...(current && !store.models.some((item) => modelValue(item) === current) ? [{ value: current, label: current }] : []),
  ];
};
const presetOptions = (stage: string) => {
  const current = own(stage).presetId;
  const fromGlobal = inherited(stage).presetId;
  const named = (id: string | undefined) => store.presets.find((item) => item.id === id)?.name ?? id;
  return [
    { value: '', label: inheritLabel(named(fromGlobal)) },
    ...store.presets.filter((item) => (!item.hidden && !item.disabled) || item.id === current).map((item) => ({ value: item.id, label: item.name })),
    ...(current && !store.presets.some((item) => item.id === current) ? [{ value: current, label: current }] : []),
  ];
};
const effortOptions = (stage: string) => [{ value: '', label: inheritLabel(inherited(stage).thinking) }, ...THINKING.map((level) => ({ value: level, label: level }))];

const contextValue = (choice: OpenSpecStageChoice) => contextSelectValue(choice, copilot);
const contextOptions = (stage: string) => {
  const shown = contextValue(inherited(stage));
  const model = own(stage).model || inherited(stage).model;
  const values = contextSelectValues(copilot, store.models.find((item) => modelValue(item) === model)?.contextWindow);
  const current = contextValue(own(stage));
  return [
    { value: '', label: inheritLabel(shown ? contextSelectName(shown) : undefined) },
    ...values.map((value) => ({ value, label: contextSelectName(value) })),
    ...(current && !values.includes(current) ? [{ value: current, label: contextSelectName(current) }] : []),
  ];
};

function change(stage: string, field: 'presetId' | 'model' | 'thinking' | 'context', value: string) {
  const next: OpenSpecStageChoice = { ...own(stage) };
  if (field === 'context') {
    delete next.contextTier;
    delete next.contextLimit;
    Object.assign(next, contextSelectFields(value, copilot));
  } else if (value) {
    next[field] = value;
  } else {
    delete next[field];
  }
  onchange(stage, Object.keys(next).length ? next : null);
}
</script>

<div class="sst" role="table" aria-label={workspace ? 'Stage settings of this workspace' : 'Stage settings'}>
  <div class="sst-row sst-head" role="row">
    <span role="columnheader">Stage</span><span role="columnheader">Persona</span><span role="columnheader">Model</span><span role="columnheader">Effort</span><span role="columnheader">Context</span><span></span>
  </div>
  {#each stages as stage (stage.name)}
    {@const choice = own(stage.name)}
    <div class="sst-row" role="row">
      <span class="sst-name" role="cell">{stage.name}{#if busy === stage.name} <Spinner size={10} />{/if}</span>
      <span role="cell"><Select options={presetOptions(stage.name)} value={choice.presetId ?? ''} onchange={(next) => change(stage.name, 'presetId', next)} ariaLabel={`Persona for ${stage.name}`} /></span>
      <span role="cell"><Select options={modelOptions(stage.name)} value={choice.model ?? ''} onchange={(next) => change(stage.name, 'model', next)} ariaLabel={`Model for ${stage.name}`} /></span>
      <span role="cell"><Select options={effortOptions(stage.name)} value={choice.thinking ?? ''} onchange={(next) => change(stage.name, 'thinking', next)} ariaLabel={`Effort for ${stage.name}`} /></span>
      <span role="cell"><Select options={contextOptions(stage.name)} value={contextValue(choice)} onchange={(next) => change(stage.name, 'context', next)} ariaLabel={`Context for ${stage.name}`} /></span>
      <span role="cell">
        {#if Object.keys(choice).length}
          <Button size="sm" title={workspace ? 'Follow the global setting again' : 'Clear this stage'} onclick={() => onchange(stage.name, null)}><Icon name="undo" size={11} />{workspace ? 'Use global' : 'Clear'}</Button>
        {/if}
      </span>
    </div>
  {/each}
</div>

<style>
  .sst { display: grid; gap: 6px; min-width: 0; }
  .sst-row { display: grid; grid-template-columns: minmax(110px, 1.1fr) repeat(4, minmax(110px, 1fr)) 96px; gap: 8px; align-items: center; min-width: 0; }
  .sst-head { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-faint, #888); }
  .sst-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
