<script lang="ts">
import Select from '../ui/Select.svelte';
import { backendDefaults, stageDefaultsFor, type BackendId, type ModelInfo, type OpenSpecStageChoice, type OpenSpecStageSettings, type StageInfo } from '@howlness/protocol';
import { shortModel } from '../format';
import { contextSelectFields, contextSelectName, contextSelectValue, contextSelectValues } from './stageContext';
import { store } from '../store.svelte';
import { effortOptions as modelEffortOptions, effortValue } from '../modelEffort';

/**
 * The four pickers of one OpenSpec stage: persona, model, effort and context, drawn as four cells of the grid they sit
 * in. Global (`local` unset): what every OpenSpec workspace starts on; every select holds a concrete value, pre-filled
 * from the stage's own persona, its tier defaults and the Defaults for new sessions, and picking another saves it for
 * the stage. Workspace (`local` set): what this workspace changes; a field left on "Global" keeps the value the global
 * choice holds. With `labelled`, each cell names itself once the `stages` container is narrow and has no column headers.
 */
let { stage, global, local, backend, models, cells = false, labelled = false, onchange }: {
  stage: StageInfo;
  global: OpenSpecStageSettings;
  local?: OpenSpecStageSettings;
  /** The backend whose picks and catalogue these selects show. */
  backend: BackendId;
  /** The allowed models of `backend`. */
  models: ModelInfo[];
  /** The cells are the cells of a table row, so they say so. */
  cells?: boolean;
  labelled?: boolean;
  /** The stage's new choice, or null when it follows the global choice again (workspace only). */
  onchange: (stage: string, choice: OpenSpecStageChoice | null) => void;
} = $props();

const workspace = $derived(local !== undefined);
const copilot = $derived(backend === 'copilot');
const choice = $derived((workspace ? local?.[stage.name] : global[stage.name]) ?? {});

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

const contextOf = (value: { contextTier?: OpenSpecStageChoice['contextTier'] | null; contextLimit?: number | null }) => contextSelectValue(value, copilot);
/** The Defaults for new sessions context size: what a stage without a context choice starts on ('' = last used). */
const defaultContext = $derived(contextOf(backendDefaults(store.app?.settings, backend).context ?? {}));

/**
 * The concrete value the global choice holds for the stage, and the value a workspace field on "Global" follows: the
 * global choice where set, else the stage's own persona, its tier's model and effort, and the default context.
 */
const shown = $derived.by(() => {
  const saved = global[stage.name] ?? {};
  const tier = tierDefaults[stage.tier];
  return {
    presetId: saved.presetId ?? stage.presetId ?? 'default',
    model: saved.model ?? tier.model ?? '',
    thinking: saved.thinking ?? tier.thinking,
    context: contextOf(saved) || defaultContext,
  };
});

const modelValue = (item: { provider: string; id: string }) => `${item.provider}/${item.id}`;
const presetName = (id: string) => store.presets.find((item) => item.id === id)?.name ?? id;
const modelName = (value: string) => (value ? shortModel(value) : 'Last used');
const contextName = (value: string) => (value ? contextSelectName(value) : 'Last used');
/** The value a select holds: the stage's own pick, or (global only) the concrete default it starts on. */
const shownValue = (field: 'presetId' | 'model' | 'thinking', fallback: string) => choice[field] ?? (workspace ? '' : fallback);
/** A saved value the current list does not hold (a retired model, a hidden persona): kept, so the pick still shows. */
const withExtra = (options: Array<{ value: string; label: string }>, values: string[], label: (value: string) => string) => [
  ...options,
  ...values.filter((value, index) => value && values.indexOf(value) === index && !options.some((item) => item.value === value)).map((value) => ({ value, label: label(value) })),
];

const presetOptions = $derived(withExtra([
  ...(workspace ? [{ value: '', label: `Global: ${presetName(shown.presetId)}` }] : []),
  ...store.presets.filter((item) => (!item.hidden && !item.disabled) || item.id === choice.presetId || item.id === shown.presetId).map((item) => ({ value: item.id, label: item.name })),
], [choice.presetId ?? shown.presetId, ...(workspace ? [] : [shown.presetId])], (value) => value));

const modelOptions = $derived.by(() => {
  // In the global choice an empty value falls back to the tier's model, so "Last used" is only a real choice while the tier has none.
  const empty = workspace ? [{ value: '', label: `Global: ${modelName(shown.model)}` }] : tierDefaults[stage.tier].model === null ? [{ value: '', label: 'Last used' }] : [];
  return withExtra([
    ...empty,
    ...models.map((item) => ({ value: modelValue(item), label: shortModel(item.id) })),
  ], [choice.model ?? shown.model, ...(workspace ? [] : [shown.model])], (value) => value);
});

const effortModel = $derived(choice.model || shown.model);
const effortOptions = $derived([
  ...(workspace ? [{ value: '', label: `Global: ${effortValue(models, effortModel, shown.thinking)}` }] : []),
  ...modelEffortOptions(models, effortModel),
]);

const contextOptions = $derived.by(() => {
  const info = models.find((item) => modelValue(item) === (choice.model || shown.model));
  const values = contextSelectValues(copilot, info?.contextWindow, info?.contextSizes);
  // An empty value falls back to the default context, so "Last used" is only a real choice while that is last used too.
  const empty = workspace ? [{ value: '', label: `Global: ${contextName(shown.context)}` }] : shown.context === '' ? [{ value: '', label: 'Last used' }] : [];
  return withExtra([
    ...empty,
    ...values.map((value) => ({ value, label: contextSelectName(value, info?.contextSizes) })),
  ], [contextOf(choice) || (workspace ? '' : shown.context), ...(workspace ? [] : [shown.context])], (value) => contextSelectName(value, info?.contextSizes));
});

function change(field: 'presetId' | 'model' | 'thinking' | 'context', value: string) {
  const next: OpenSpecStageChoice = { ...choice };
  if (field === 'context') {
    delete next.contextTier;
    delete next.contextLimit;
    Object.assign(next, contextSelectFields(value, copilot));
  } else if (value) {
    next[field] = value;
    if (field === 'model' && next.thinking) next.thinking = effortValue(models, value, next.thinking);
  } else {
    delete next[field];
    if (field === 'model' && next.thinking) next.thinking = effortValue(models, workspace ? shown.model : tierDefaults[stage.tier].model, next.thinking);
  }
  onchange(stage.name, Object.keys(next).length ? next : null);
}
</script>

<span class="sst-cell" class:sst-labelled={labelled} role={cells ? 'cell' : undefined}>
  <span class="sst-label" aria-hidden="true">Persona</span>
  <Select options={presetOptions} value={shownValue('presetId', shown.presetId)} onchange={(next) => change('presetId', next)} ariaLabel={`Persona for ${stage.name}`} />
</span>
<span class="sst-cell" class:sst-labelled={labelled} role={cells ? 'cell' : undefined}>
  <span class="sst-label" aria-hidden="true">Model</span>
  <Select options={modelOptions} value={shownValue('model', shown.model)} onchange={(next) => change('model', next)} ariaLabel={`Model for ${stage.name}`} />
</span>
<span class="sst-cell" class:sst-labelled={labelled} role={cells ? 'cell' : undefined}>
  <span class="sst-label" aria-hidden="true">Effort</span>
  <Select options={effortOptions} value={workspace && !choice.thinking ? '' : effortValue(models, effortModel, choice.thinking ?? shown.thinking)} onchange={(next) => change('thinking', next)} ariaLabel={`Effort for ${stage.name}`} />
</span>
<span class="sst-cell" class:sst-labelled={labelled} role={cells ? 'cell' : undefined}>
  <span class="sst-label" aria-hidden="true">Context</span>
  <Select options={contextOptions} value={contextOf(choice) || (workspace ? '' : shown.context)} onchange={(next) => change('context', next)} ariaLabel={`Context for ${stage.name}`} />
</span>

<style>
  .sst-cell { display: grid; gap: 3px; min-width: 0; }
  .sst-label { display: none; font-size: var(--type-hint); color: var(--muted); }
  /* Inside the "stages" container the column headers drop out when it is narrow, so each cell names itself. */
  @container stages (max-width: 760px) {
    .sst-labelled .sst-label { display: block; }
  }
</style>
