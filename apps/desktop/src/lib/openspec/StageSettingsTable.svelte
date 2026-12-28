<script lang="ts">
import Select from '../ui/Select.svelte';
import Button from '../ui/Button.svelte';
import { backendDefaults, stageDefaultsFor, type BackendId, type ModelInfo, type OpenSpecStageChoice, type OpenSpecStageSettings, type StageInfo } from '@howlness/protocol';
import { shortModel } from '../format';
import { contextSelectFields, contextSelectName, contextSelectValue, contextSelectValues } from './stageContext';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';

/**
 * The agent, model, effort and context of each OpenSpec stage. Global (`local` unset): what every OpenSpec workspace
 * starts on; every select holds a concrete value, pre-filled from the stage's own persona, its tier defaults and the
 * Defaults for new sessions, and picking another saves it for the stage. Workspace (`local` set): what this workspace
 * changes; a field left on "Global" keeps the value the global table holds. `single`: the pickers of one stage, each
 * under its name, for a place that already says which stage it is.
 */
let { stages, global, local, backend, models, busy = null, single = false, onchange }: {
  stages: StageInfo[];
  global: OpenSpecStageSettings;
  local?: OpenSpecStageSettings;
  /** The backend whose picks and catalogue this table shows. */
  backend: BackendId;
  /** The allowed models of `backend`. */
  models: ModelInfo[];
  /** The stage whose save is running. */
  busy?: string | null;
  single?: boolean;
  /** A stage's new choice, or null when it follows the global choice again (workspace table only). */
  onchange: (stage: string, choice: OpenSpecStageChoice | null) => void;
} = $props();

const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const workspace = $derived(local !== undefined);
const copilot = $derived(backend === 'copilot');
const own = (stage: string): OpenSpecStageChoice => (workspace ? local?.[stage] : global[stage]) ?? {};

/** The tier defaults the engine runs a stage on (`DEFAULT_STAGE_DEFAULTS` in stages.ts, with the saved overrides). */
const tierDefaults = $derived.by(() => {
  const saved = stageDefaultsFor(store.app?.settings, backend);
  const tier = (key: 'strong' | 'normal') => {
    const pick = saved?.[key];
    return {
      model: typeof pick?.model === 'string' && pick.model.trim() ? pick.model.trim() : null,
      thinking: typeof pick?.thinking === 'string' && pick.thinking.trim() ? pick.thinking.trim() : key === 'strong' ? 'high' : 'medium',
    };
  };
  return { strong: tier('strong'), normal: tier('normal') };
});

const contextOf = (choice: { contextTier?: OpenSpecStageChoice['contextTier'] | null; contextLimit?: number | null }) => contextSelectValue(choice, copilot);
/** The Defaults for new sessions context size: what a stage without a context choice starts on ('' = last used). */
const defaultContext = $derived(contextOf(backendDefaults(store.app?.settings, backend).context ?? {}));

/**
 * The concrete value the global table holds for a stage, and the value a workspace field on "Global" follows: the
 * global choice where set, else the stage's own persona, its tier's model and effort, and the default context.
 */
function resolved(stage: StageInfo) {
  const saved = global[stage.name] ?? {};
  const tier = tierDefaults[stage.tier];
  return {
    presetId: saved.presetId ?? stage.presetId ?? 'default',
    model: saved.model ?? tier.model ?? '',
    thinking: saved.thinking ?? tier.thinking,
    context: contextOf(saved) || defaultContext,
  };
}

const modelValue = (item: { provider: string; id: string }) => `${item.provider}/${item.id}`;
const presetName = (id: string) => store.presets.find((item) => item.id === id)?.name ?? id;
const modelName = (value: string) => (value ? shortModel(value) : 'Last used');
const contextName = (value: string) => (value ? contextSelectName(value) : 'Last used');
/** The value a select holds: the stage's own pick, or (global table only) the concrete default it starts on. */
const shownValue = (choice: OpenSpecStageChoice, field: 'presetId' | 'model' | 'thinking', fallback: string) =>
  choice[field] ?? (workspace ? '' : fallback);
/** A saved value the current list does not hold (a retired model, a hidden persona): kept, so the pick still shows. */
const withExtra = (options: Array<{ value: string; label: string }>, values: string[], label: (value: string) => string) => [
  ...options,
  ...values.filter((value, index) => value && values.indexOf(value) === index && !options.some((item) => item.value === value)).map((value) => ({ value, label: label(value) })),
];

const presetOptions = (stage: StageInfo) => {
  const choice = own(stage.name);
  const shown = resolved(stage);
  const current = choice.presetId ?? shown.presetId;
  return withExtra([
    ...(workspace ? [{ value: '', label: `Global: ${presetName(shown.presetId)}` }] : []),
    ...store.presets.filter((item) => (!item.hidden && !item.disabled) || item.id === choice.presetId || item.id === shown.presetId).map((item) => ({ value: item.id, label: item.name })),
  ], [current, ...(workspace ? [] : [shown.presetId])], (value) => value);
};
const modelOptions = (stage: StageInfo) => {
  const choice = own(stage.name);
  const shown = resolved(stage);
  const current = choice.model ?? shown.model;
  // In the global table an empty value falls back to the tier's model, so "Last used" is only a real choice while the tier has none.
  const empty = workspace ? [{ value: '', label: `Global: ${modelName(shown.model)}` }] : tierDefaults[stage.tier].model === null ? [{ value: '', label: 'Last used' }] : [];
  return withExtra([
    ...empty,
    ...models.map((item) => ({ value: modelValue(item), label: shortModel(item.id) })),
  ], [current, ...(workspace ? [] : [shown.model])], (value) => value);
};
const effortOptions = (stage: StageInfo) => {
  const shown = resolved(stage);
  return [
    ...(workspace ? [{ value: '', label: `Global: ${shown.thinking}` }] : []),
    ...THINKING.map((level) => ({ value: level, label: level })),
  ];
};
const contextOptions = (stage: StageInfo) => {
  const choice = own(stage.name);
  const shown = resolved(stage);
  const model = choice.model || shown.model;
  const info = models.find((item) => modelValue(item) === model);
  const values = contextSelectValues(copilot, info?.contextWindow, info?.contextSizes);
  const current = contextOf(choice) || (workspace ? '' : shown.context);
  // An empty value falls back to the default context, so "Last used" is only a real choice while that is last used too.
  const empty = workspace ? [{ value: '', label: `Global: ${contextName(shown.context)}` }] : shown.context === '' ? [{ value: '', label: 'Last used' }] : [];
  return withExtra([
    ...empty,
    ...values.map((value) => ({ value, label: contextSelectName(value, info?.contextSizes) })),
  ], [current, ...(workspace ? [] : [shown.context])], (value) => contextSelectName(value, info?.contextSizes));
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

{#snippet persona(stage: StageInfo)}
  {@const choice = own(stage.name)}
  {@const shown = resolved(stage)}
  <Select options={presetOptions(stage)} value={shownValue(choice, 'presetId', shown.presetId)} onchange={(next) => change(stage.name, 'presetId', next)} ariaLabel={`Persona for ${stage.name}`} />
{/snippet}
{#snippet model(stage: StageInfo)}
  {@const choice = own(stage.name)}
  {@const shown = resolved(stage)}
  <Select options={modelOptions(stage)} value={shownValue(choice, 'model', shown.model)} onchange={(next) => change(stage.name, 'model', next)} ariaLabel={`Model for ${stage.name}`} />
{/snippet}
{#snippet effort(stage: StageInfo)}
  {@const choice = own(stage.name)}
  {@const shown = resolved(stage)}
  <Select options={effortOptions(stage)} value={shownValue(choice, 'thinking', shown.thinking)} onchange={(next) => change(stage.name, 'thinking', next)} ariaLabel={`Effort for ${stage.name}`} />
{/snippet}
{#snippet context(stage: StageInfo)}
  {@const choice = own(stage.name)}
  {@const shown = resolved(stage)}
  <Select options={contextOptions(stage)} value={contextOf(choice) || (workspace ? '' : shown.context)} onchange={(next) => change(stage.name, 'context', next)} ariaLabel={`Context for ${stage.name}`} />
{/snippet}

{#if single}
  {#each stages as stage (stage.name)}
    <div class="sst-single" role="group" aria-label={`What ${stage.name} starts with`}>
      <div class="sst-field"><span class="sst-label">Persona</span>{@render persona(stage)}</div>
      <div class="sst-field"><span class="sst-label">Model</span>{@render model(stage)}</div>
      <div class="sst-field"><span class="sst-label">Effort</span>{@render effort(stage)}</div>
      <div class="sst-field"><span class="sst-label">Context</span>{@render context(stage)}</div>
    </div>
  {/each}
{:else}
<div class="sst" role="table" aria-label={workspace ? 'Stage settings of this workspace' : 'Stage settings'}>
  <div class="sst-row sst-head" role="row">
    <span role="columnheader">Stage</span><span role="columnheader">Persona</span><span role="columnheader">Model</span><span role="columnheader">Effort</span><span role="columnheader">Context</span><span></span>
  </div>
  {#each stages as stage (stage.name)}
    {@const choice = own(stage.name)}
    <div class="sst-row" role="row">
      <span class="sst-name" role="cell">{stage.name}{#if busy === stage.name} <Spinner size={10} />{/if}</span>
      <span role="cell">{@render persona(stage)}</span>
      <span role="cell">{@render model(stage)}</span>
      <span role="cell">{@render effort(stage)}</span>
      <span role="cell">{@render context(stage)}</span>
      <span role="cell">
        {#if workspace && Object.keys(choice).length}
          <Button size="sm" title="Follow the global setting again" onclick={() => onchange(stage.name, null)}><Icon name="undo" size={11} />Use global</Button>
        {/if}
      </span>
    </div>
  {/each}
</div>
{/if}

<style>
  .sst { display: grid; gap: 6px; min-width: 0; }
  .sst-row { display: grid; grid-template-columns: minmax(110px, 1.1fr) repeat(4, minmax(110px, 1fr)) 96px; gap: 8px; align-items: center; min-width: 0; }
  .sst-head { font-size: var(--type-hint); color: var(--text-faint, #888); }
  .sst-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sst-single { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 6px 8px; min-width: 0; }
  .sst-field { display: grid; gap: 3px; min-width: 0; }
  .sst-label { font-size: var(--type-hint); color: var(--muted); }
</style>
